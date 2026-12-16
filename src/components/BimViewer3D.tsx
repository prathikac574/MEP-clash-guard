import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  ShieldAlert,
  Layers,
  Info,
  Box,
  AlertTriangle,
} from 'lucide-react';

export interface BimElement {
  id: string;
  expressID: number;
  globalId: string;
  name: string;
  entityType: string;
  category: 'Mechanical' | 'Electrical' | 'Plumbing' | 'Structural' | 'Unclassified';
  storey: string;
  hasGeometry: boolean;
  bbox: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  } | null;
  dimensions: { width: number; height: number; depth: number } | null;
  center: { x: number; y: number; z: number } | null;
  properties: Record<string, string | number | boolean>;
  meshBuffers?: Array<{
    positions: number[];
    indices: number[];
    matrix: number[];
  }>;
}

export interface HighlightClash {
  id: string;
  elementAId: string;
  elementAName: string;
  elementBId: string;
  elementBName: string;
  severity: string;
  location: string;
  clashCenter: { x: number; y: number; z: number };
  intersectionBox: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  };
}

interface BimViewer3DProps {
  elements: BimElement[];
  activeModel: {
    filename: string;
    schema: string;
    isSample?: boolean;
    storeys?: string[];
  } | null;
  highlightedClash: HighlightClash | null;
  onClearClashHighlight: () => void;
  onRunClashDetection: () => void;
  onGoToUpload: () => void;
  onViewClashes: () => void;
}

const CATEGORY_COLORS: Record<string, number> = {
  Mechanical: 0x3978f6,
  Electrical: 0xf59e0b,
  Plumbing: 0x19a974,
  Structural: 0x64748b,
  Unclassified: 0x94a3b8,
};

function paintEmissive(mat: THREE.MeshStandardMaterial, isClash: boolean, isSelected: boolean) {
  mat.emissive.set(isSelected ? 0x20c8e8 : isClash ? 0x991b1b : 0x000000);
  mat.emissiveIntensity = isSelected ? 0.45 : isClash ? 0.35 : 0;
}

export const BimViewer3D: React.FC<BimViewer3DProps> = ({
  elements,
  activeModel,
  highlightedClash,
  onClearClashHighlight,
  onRunClashDetection,
  onGoToUpload,
  onViewClashes,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sceneGroupRef = useRef<THREE.Group | null>(null);
  const meshMapRef = useRef<Map<string, THREE.Object3D[]>>(new Map());
  const matMapRef = useRef<Map<string, THREE.MeshStandardMaterial>>(new Map());
  const selectedIdRef = useRef<string | null>(null);
  const defaultBoundsRef = useRef<{ center: THREE.Vector3; size: number }>({
    center: new THREE.Vector3(0, 0, 0),
    size: 20,
  });

  const [visibleCategories, setVisibleCategories] = useState<Record<string, boolean>>({
    Mechanical: true,
    Electrical: true,
    Plumbing: true,
    Structural: true,
    Unclassified: true,
  });
  const [selectedStorey, setSelectedStorey] = useState<string>('All');
  const [selectedElement, setSelectedElement] = useState<BimElement | null>(null);
  // Mirrors the selection so the scene effect can read it without re-running (and resetting the camera) on every click
  selectedIdRef.current = selectedElement?.id ?? null;

  const storeys = Array.from(
    new Set(elements.map((e) => e.storey).filter((s) => s && s !== 'Unassigned'))
  );

  const geometricElements = elements.filter((e) => e.hasGeometry && e.bbox);
  const usesMeshBuffers = geometricElements.some((e) => e.meshBuffers && e.meshBuffers.length > 0);

  const fitToBounds = (center: THREE.Vector3, size: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const dist = Math.max(size * 1.4, 8);
    cam.near = Math.max(0.05, dist / 2000);
    cam.far = Math.max(2000, dist * 40);
    cam.updateProjectionMatrix();
    cam.position.set(center.x + dist * 0.75, center.y + dist * 0.55, center.z + dist * 0.75);
    ctrl.target.copy(center);
    ctrl.update();
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x101827);

    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 2000);
    camera.position.set(18, 14, 18);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.screenSpacePanning = true;
    controlsRef.current = controls;

    // Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
    keyLight.position.set(30, 45, 25);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x20c8e8, 0.28);
    fillLight.position.set(-25, 15, -25);
    scene.add(fillLight);

    const grid = new THREE.GridHelper(60, 60, 0x3978f6, 0x1e293b);
    grid.position.y = -0.02;
    scene.add(grid);

    const group = new THREE.Group();
    scene.add(group);
    sceneGroupRef.current = group;
    meshMapRef.current.clear();
    matMapRef.current.clear();

    // Filter elements by category and storey
    const visibleEls = geometricElements.filter((el) => {
      if (!visibleCategories[el.category]) return false;
      if (selectedStorey !== 'All' && el.storey !== selectedStorey) return false;
      return true;
    });

    const overallBox = new THREE.Box3();

    visibleEls.forEach((el) => {
      const baseColor = CATEGORY_COLORS[el.category] ?? 0x94a3b8;
      const isClashElement =
        highlightedClash &&
        (el.id === highlightedClash.elementAId || el.id === highlightedClash.elementBId);
      const mat = new THREE.MeshStandardMaterial({
        color: isClashElement ? 0xe64b5b : baseColor,
        roughness: 0.35,
        metalness: 0.18,
        transparent: Boolean(highlightedClash && !isClashElement),
        opacity: highlightedClash && !isClashElement ? 0.32 : 0.94,
      });
      paintEmissive(mat, Boolean(isClashElement), selectedIdRef.current === el.id);
      matMapRef.current.set(el.id, mat);

      const createdMeshes: THREE.Object3D[] = [];

      if (el.meshBuffers && el.meshBuffers.length > 0) {
        for (const buf of el.meshBuffers) {
          const geom = new THREE.BufferGeometry();
          geom.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
          geom.setIndex(buf.indices);
          geom.computeVertexNormals();
          const mesh = new THREE.Mesh(geom, mat);
          const m = new THREE.Matrix4();
          m.fromArray(buf.matrix);
          mesh.applyMatrix4(m);
          mesh.userData = { element: el };
          group.add(mesh);
          createdMeshes.push(mesh);
          overallBox.expandByObject(mesh);
        }
      } else if (el.bbox) {
        // Derived bounding-box geometry fallback when tessellated buffers were omitted
        const b = el.bbox;
        const dx = Math.max(b.maxX - b.minX, 0.05);
        const dy = Math.max(b.maxY - b.minY, 0.05);
        const dz = Math.max(b.maxZ - b.minZ, 0.05);
        const geom = new THREE.BoxGeometry(dx, dy, dz);
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, (b.minZ + b.maxZ) / 2);
        mesh.userData = { element: el };
        group.add(mesh);
        createdMeshes.push(mesh);
        overallBox.expandByObject(mesh);
      }

      meshMapRef.current.set(el.id, createdMeshes);
    });

    // Clash intersection marker
    let clashBeacon: THREE.Mesh | null = null;
    if (highlightedClash) {
      const ib = highlightedClash.intersectionBox;
      const sx = Math.max(ib.maxX - ib.minX, 0.25);
      const sy = Math.max(ib.maxY - ib.minY, 0.25);
      const sz = Math.max(ib.maxZ - ib.minZ, 0.25);

      const clashBoxGeom = new THREE.BoxGeometry(sx + 0.08, sy + 0.08, sz + 0.08);
      const clashBoxMat = new THREE.MeshBasicMaterial({
        color: 0xff3b30,
        wireframe: true,
      });
      const clashWire = new THREE.Mesh(clashBoxGeom, clashBoxMat);
      clashWire.position.set(
        highlightedClash.clashCenter.x,
        highlightedClash.clashCenter.y,
        highlightedClash.clashCenter.z
      );
      group.add(clashWire);

      const beaconGeom = new THREE.SphereGeometry(0.32, 20, 20);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: 0xf5a623,
        transparent: true,
        opacity: 0.78,
      });
      clashBeacon = new THREE.Mesh(beaconGeom, beaconMat);
      clashBeacon.position.set(
        highlightedClash.clashCenter.x,
        highlightedClash.clashCenter.y,
        highlightedClash.clashCenter.z
      );
      group.add(clashBeacon);
    }

    if (!overallBox.isEmpty()) {
      const center = new THREE.Vector3();
      const sizeVec = new THREE.Vector3();
      overallBox.getCenter(center);
      overallBox.getSize(sizeVec);
      const maxDim = Math.max(sizeVec.x, sizeVec.y, sizeVec.z, 6);
      defaultBoundsRef.current = { center, size: maxDim };

      if (highlightedClash) {
        const cVec = new THREE.Vector3(
          highlightedClash.clashCenter.x,
          highlightedClash.clashCenter.y,
          highlightedClash.clashCenter.z
        );
        fitToBounds(cVec, 5);
      } else {
        fitToBounds(center, maxDim);
      }
    }

    // Raycaster for element click selection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (ev: PointerEvent) => {
      downPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerUp = (ev: PointerEvent) => {
      const distMoved = Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y);
      if (distMoved > 5) return; // Ignore orbit drags

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(group.children, false);
      const hitEl = hits.find((h) => h.object.userData?.element)?.object.userData.element as BimElement | undefined;
      if (hitEl) {
        setSelectedElement(hitEl);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let animId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      animId = requestAnimationFrame(animate);
      if (clashBeacon) {
        const s = 1 + Math.sin(clock.getElapsedTime() * 4) * 0.18;
        clashBeacon.scale.set(s, s, s);
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      // Free GPU memory: geometries and materials are recreated on every rebuild
      scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mats)) mats.forEach((x) => x.dispose());
        else if (mats) mats.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
      matMapRef.current.clear();
      meshMapRef.current.clear();
      if (cameraRef.current === camera) cameraRef.current = null;
      if (controlsRef.current === controls) controlsRef.current = null;
    };
    // Selection is applied by the effect below; keeping it out of these deps preserves the camera on click
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements, visibleCategories, selectedStorey, highlightedClash, Boolean(activeModel)]);

  // Highlight the selected element without rebuilding the scene
  useEffect(() => {
    matMapRef.current.forEach((mat, id) => {
      const isClash =
        !!highlightedClash && (id === highlightedClash.elementAId || id === highlightedClash.elementBId);
      paintEmissive(mat, isClash, id === selectedElement?.id);
    });
  }, [selectedElement?.id, highlightedClash]);

  // Drop a selection / storey filter that no longer exists after switching model or project
  useEffect(() => {
    setSelectedElement((prev) => (prev && elements.some((e) => e.id === prev.id) ? prev : null));
    setSelectedStorey((prev) =>
      prev === 'All' || elements.some((e) => e.storey === prev) ? prev : 'All'
    );
  }, [elements]);

  const handleZoom = (factor: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const offset = cam.position.clone().sub(ctrl.target).multiplyScalar(factor);
    cam.position.copy(ctrl.target).add(offset);
    ctrl.update();
  };

  if (!activeModel || elements.length === 0) {
    return (
      <div className="glass-surface rounded-2xl p-12 text-center space-y-4">
        <div className="w-16 h-16 bg-[#0a0908]/10 text-[#0a0908] rounded-2xl mx-auto flex items-center justify-center border border-black/10">
          <Box className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-bold text-[#0a0908]">No IFC Model Loaded in Viewer</h3>
        <p className="text-xs text-[#0d0c0b]/60 max-w-md mx-auto">
          Upload a valid .ifc or .ifczip BIM model in this project, or load the sample IFC model from the Upload page to inspect 3D geometry and run clash detection.
        </p>
        <button
          onClick={onGoToUpload}
          className="px-6 py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition shadow-md cursor-pointer"
        >
          Go to IFC Model Upload
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-4 animate-fade-in">
      {/* Model Provenance & Geometry Notice */}
      <div className="glass-surface px-5 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-bold text-[#0a0908]">{activeModel.filename}</span>
          <span className="px-2.5 py-0.5 bg-[#0a0908]/10 text-[#0a0908] font-semibold rounded-full border border-black/10">
            {activeModel.schema}
          </span>
          {activeModel.isSample && (
            <span className="px-2.5 py-0.5 bg-amber-100/80 text-amber-900 font-bold rounded-full border border-amber-300/60">
              Sample Demo Data
            </span>
          )}
          <span className="text-[#0d0c0b]/60">
            {usesMeshBuffers ? 'Extracted IFC Mesh Geometry' : 'Bounding-Box Prototype Geometry'} • {geometricElements.length} Geometric Elements
          </span>
        </div>

        <div className="flex items-center gap-2">
          {highlightedClash && (
            <button
              onClick={onClearClashHighlight}
              className="px-3 py-1.5 bg-rose-50/80 backdrop-blur-md text-rose-700 border border-rose-200 rounded-full text-xs font-semibold hover:bg-rose-100 transition cursor-pointer"
            >
              Clear Clash Focus ({highlightedClash.id})
            </button>
          )}
          <button
            onClick={onRunClashDetection}
            className="px-4 py-2 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Run Clash Detection
          </button>
        </div>
      </div>

      {/* Category & Storey Controls + Camera Toolbar */}
      <div className="glass-surface px-5 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-bold text-[#0d0c0b]/45 uppercase tracking-wider mr-1">Disciplines:</span>
          {(['Mechanical', 'Electrical', 'Plumbing', 'Structural', 'Unclassified'] as const).map((cat) => (
            <label
              key={cat}
              className="glass-subcard flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2.5 py-1.5 rounded-xl"
            >
              <input
                type="checkbox"
                checked={visibleCategories[cat]}
                onChange={(e) => setVisibleCategories({ ...visibleCategories, [cat]: e.target.checked })}
                className="rounded accent-[#0a0908]"
              />
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: `#${CATEGORY_COLORS[cat].toString(16).padStart(6, '0')}` }}
              />
              {cat}
            </label>
          ))}

          {storeys.length > 0 && (
            <div className="flex items-center gap-2 ml-2">
              <Layers className="w-3.5 h-3.5 text-[#0d0c0b]/50" />
              <select
                value={selectedStorey}
                onChange={(e) => setSelectedStorey(e.target.value)}
                className="glass-input text-xs rounded-xl px-2.5 py-1.5 font-semibold outline-none"
              >
                <option value="All">All Storeys ({storeys.length})</option>
                {storeys.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => handleZoom(0.75)}
            className="glass-subcard p-2 hover:bg-white/80 rounded-xl text-[#0a0908] transition cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => handleZoom(1.3)}
            className="glass-subcard p-2 hover:bg-white/80 rounded-xl text-[#0a0908] transition cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            onClick={() => fitToBounds(defaultBoundsRef.current.center, defaultBoundsRef.current.size)}
            className="glass-subcard p-2 hover:bg-white/80 rounded-xl text-[#0a0908] transition flex items-center gap-1 text-xs font-semibold px-2.5 cursor-pointer"
            title="Fit Model to Screen"
          >
            <Maximize2 className="w-3.5 h-3.5" /> Fit
          </button>
          <button
            onClick={() => {
              setSelectedElement(null);
              onClearClashHighlight();
              fitToBounds(defaultBoundsRef.current.center, defaultBoundsRef.current.size);
            }}
            className="glass-subcard p-2 hover:bg-white/80 rounded-xl text-[#0a0908] transition flex items-center gap-1 text-xs font-semibold px-2.5 cursor-pointer"
            title="Reset Camera"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Main 3D Viewport & Right Inspector */}
      <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-[520px]">
        <div
          ref={mountRef}
          className="flex-1 bg-[#09090b] rounded-2xl border border-white/15 relative overflow-hidden shadow-2xl min-h-[420px]"
        />

        <div className="w-full lg:w-80 glass-surface rounded-2xl p-5 flex flex-col justify-between shrink-0">
          <div className="space-y-4 overflow-y-auto max-h-[460px]">
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <h4 className="font-bold text-sm text-[#0a0908] flex items-center gap-2">
                <Info className="w-4 h-4 text-[#0a0908]" /> Element Inspector
              </h4>
              <span className="text-[10px] text-[#0d0c0b]/45">Click 3D element</span>
            </div>

            {highlightedClash && (
              <div className="p-3 bg-rose-50/85 backdrop-blur-md border border-rose-200 rounded-xl space-y-1 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-rose-700">
                  <AlertTriangle className="w-3.5 h-3.5" /> Highlighted Clash: {highlightedClash.id}
                </div>
                <p className="text-rose-700 text-[11px]">
                  {highlightedClash.elementAName} vs {highlightedClash.elementBName}
                </p>
                <p className="text-[10px] text-rose-600">
                  Severity: {highlightedClash.severity} • {highlightedClash.location}
                </p>
              </div>
            )}

            {selectedElement ? (
              <div className="space-y-2.5 text-xs">
                <div className="p-3 glass-subcard rounded-xl">
                  <span className="text-[#0d0c0b]/50 block text-[10px]">GlobalId</span>
                  <p className="font-mono font-semibold text-[#0a0908] mt-0.5 break-all">{selectedElement.globalId}</p>
                </div>
                <div className="p-3 glass-subcard rounded-xl">
                  <span className="text-[#0d0c0b]/50 block text-[10px]">Element Name</span>
                  <p className="font-semibold text-[#0a0908] mt-0.5">{selectedElement.name}</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-3 glass-subcard rounded-xl">
                    <span className="text-[#0d0c0b]/50 block text-[10px]">IFC Entity Type</span>
                    <p className="font-semibold text-[#0a0908] mt-0.5 break-all">{selectedElement.entityType}</p>
                  </div>
                  <div className="p-3 glass-subcard rounded-xl">
                    <span className="text-[#0d0c0b]/50 block text-[10px]">MEP Category</span>
                    <p className="font-semibold text-[#0a0908] mt-0.5">{selectedElement.category}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-3 glass-subcard rounded-xl">
                    <span className="text-[#0d0c0b]/50 block text-[10px]">Storey</span>
                    <p className="font-semibold text-[#0a0908] mt-0.5">{selectedElement.storey}</p>
                  </div>
                  <div className="p-3 glass-subcard rounded-xl">
                    <span className="text-[#0d0c0b]/50 block text-[10px]">Dimensions (m)</span>
                    <p className="font-semibold text-[#0a0908] mt-0.5">
                      {selectedElement.dimensions
                        ? `${selectedElement.dimensions.width} × ${selectedElement.dimensions.height} × ${selectedElement.dimensions.depth}`
                        : 'N/A'}
                    </p>
                  </div>
                </div>

                {Object.keys(selectedElement.properties || {}).length > 0 && (
                  <div className="p-3 glass-subcard rounded-xl space-y-1">
                    <span className="text-[#0d0c0b]/50 block text-[10px] mb-1">IFC Properties</span>
                    {Object.entries(selectedElement.properties)
                      .slice(0, 8)
                      .map(([k, v]) => (
                        <div key={k} className="flex justify-between text-[11px] gap-2">
                          <span className="text-[#0d0c0b]/55 truncate">{k}</span>
                          <span className="font-medium text-[#0a0908] truncate">{String(v)}</span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-8 text-xs text-[#0d0c0b]/50 space-y-2">
                <p>Click any 3D MEP or structural element in the viewport to inspect its IFC GlobalId, category, storey, dimensions, and properties.</p>
                <p className="text-[11px] text-[#0d0c0b]/40 pt-2">
                  Controls: Left-drag Orbit • Right-drag Pan • Scroll Zoom
                </p>
              </div>
            )}
          </div>

          <button
            onClick={onViewClashes}
            className="mt-4 w-full py-2.5 bg-[#0a0908]/90 hover:bg-black text-white rounded-full text-xs font-semibold transition cursor-pointer"
          >
            View Clash Results
          </button>
        </div>
      </div>
    </div>
  );
};
