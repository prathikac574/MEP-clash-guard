import * as WebIFC from 'web-ifc';
import JSZip from 'jszip';
import path from 'path';
import crypto from 'crypto';

export type MepCategory = 'Mechanical' | 'Electrical' | 'Plumbing' | 'Structural' | 'Unclassified';

export interface BoundingBox3D {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface ParsedIfcElement {
  id: string;
  expressID: number;
  globalId: string;
  name: string;
  entityType: string;
  category: MepCategory;
  storey: string;
  hasGeometry: boolean;
  bbox: BoundingBox3D | null;
  dimensions: { width: number; height: number; depth: number } | null;
  center: { x: number; y: number; z: number } | null;
  properties: Record<string, string | number | boolean>;
  // Optional simplified triangulated geometry for Three.js rendering (capped for performance)
  meshBuffers?: Array<{
    positions: number[];
    indices: number[];
    matrix: number[];
  }>;
}

export interface SpatialNodeSummary {
  expressID: number;
  type: string;
  name: string;
  children: SpatialNodeSummary[];
}

export interface IfcProcessingResult {
  schema: string;
  sha256: string;
  byteSize: number;
  spatialStructure: SpatialNodeSummary | null;
  storeys: string[];
  elements: ParsedIfcElement[];
  summary: {
    totalElements: number;
    elementsWithGeometry: number;
    byCategory: Record<MepCategory, number>;
    storeyCount: number;
  };
}

let apiPromise: Promise<WebIFC.IfcAPI> | null = null;

async function getIfcApi(): Promise<WebIFC.IfcAPI> {
  if (!apiPromise) {
    apiPromise = (async () => {
      const api = new WebIFC.IfcAPI();
      const wasmDir = path.resolve(process.cwd(), 'node_modules/web-ifc') + path.sep;
      api.SetWasmPath(wasmDir, true);
      await api.Init((wasmFile: string) => path.join(wasmDir, wasmFile));
      return api;
    })();
  }
  return apiPromise;
}

export function classifyIfcElement(
  entityType: string,
  name: string,
  properties: Record<string, string | number | boolean>
): MepCategory {
  const typeUpper = (entityType || '').toUpperCase();
  const textHint = `${name || ''} ${Object.values(properties).join(' ')}`.toUpperCase();

  // Explicit Mechanical HVAC types
  if (
    typeUpper.includes('DUCT') ||
    typeUpper.includes('AIRTERMINAL') ||
    typeUpper.includes('DAMPER') ||
    typeUpper.includes('FAN') ||
    typeUpper.includes('CHILLER') ||
    typeUpper.includes('BOILER') ||
    typeUpper.includes('COIL') ||
    typeUpper.includes('HEATEXCHANGER') ||
    typeUpper.includes('UNITARYEQUIPMENT') ||
    typeUpper.includes('EVAPORATIVE') ||
    typeUpper.includes('HUMIDIFIER') ||
    typeUpper.includes('COMPRESSOR') ||
    typeUpper.includes('COOLINGTOWER') ||
    typeUpper.includes('AIRTOAIRHEATRECOVERY')
  ) {
    return 'Mechanical';
  }

  // Explicit Electrical types
  if (
    typeUpper.includes('CABLECARRIER') ||
    typeUpper.includes('CABLESEGMENT') ||
    typeUpper.includes('CABLEFITTING') ||
    typeUpper.includes('ELECTRIC') ||
    typeUpper.includes('LIGHTFIXTURE') ||
    typeUpper.includes('LAMP') ||
    typeUpper.includes('JUNCTIONBOX') ||
    typeUpper.includes('SWITCHINGDEVICE') ||
    typeUpper.includes('TRANSFORMER') ||
    typeUpper.includes('OUTLET') ||
    typeUpper.includes('PROTECTIVEDEVICE') ||
    typeUpper.includes('SOLARDEVICE') ||
    typeUpper.includes('AUDIOVISUALAPPLIANCE') ||
    typeUpper.includes('COMMUNICATIONSAPPLIANCE')
  ) {
    return 'Electrical';
  }

  // Explicit Plumbing & Piping types
  if (
    typeUpper.includes('PIPE') ||
    typeUpper.includes('VALVE') ||
    typeUpper.includes('SANITARY') ||
    typeUpper.includes('WASTETERMINAL') ||
    typeUpper.includes('FIRESUPPRESSION') ||
    typeUpper.includes('FIRETERMINAL') ||
    typeUpper.includes('INTERCEPTOR') ||
    typeUpper.includes('STACKTERMINAL')
  ) {
    return 'Plumbing';
  }

  // Shared MEP flow types disambiguated via property/name hints
  if (
    typeUpper.includes('FLOW') ||
    typeUpper.includes('PUMP') ||
    typeUpper.includes('TANK') ||
    typeUpper.includes('FILTER') ||
    typeUpper.includes('DISTRIBUTION')
  ) {
    if (textHint.includes('HVAC') || textHint.includes('AIR') || textHint.includes('VENT') || textHint.includes('CHILL') || textHint.includes('EXHAUST')) {
      return 'Mechanical';
    }
    if (textHint.includes('ELEC') || textHint.includes('POWER') || textHint.includes('VOLT') || textHint.includes('PANEL') || textHint.includes('CONDUIT')) {
      return 'Electrical';
    }
    if (textHint.includes('WATER') || textHint.includes('PLUMB') || textHint.includes('SPRINKLER') || textHint.includes('DRAIN') || textHint.includes('SEWER') || textHint.includes('GAS')) {
      return 'Plumbing';
    }
  }

  // Structural elements (kept distinct for context, excluded from MEP-vs-MEP clash pairs unless configured)
  if (
    typeUpper === 'IFCBEAM' ||
    typeUpper === 'IFCCOLUMN' ||
    typeUpper === 'IFCSLAB' ||
    typeUpper === 'IFCWALL' ||
    typeUpper === 'IFCWALLSTANDARDCASE' ||
    typeUpper === 'IFCFOOTING' ||
    typeUpper === 'IFCMEMBER' ||
    typeUpper === 'IFCPLATE' ||
    typeUpper === 'IFCROOF' ||
    typeUpper === 'IFCSTAIR' ||
    typeUpper === 'IFCRAMP' ||
    typeUpper === 'IFCCURTAINWALL' ||
    typeUpper === 'IFCPILE'
  ) {
    return 'Structural';
  }

  // Do not guess when there is insufficient information
  return 'Unclassified';
}

export async function extractIfcBufferFromUpload(
  rawBuffer: Buffer,
  filename: string
): Promise<{ ifcBuffer: Uint8Array; sha256: string }> {
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.ifc') && !lower.endsWith('.ifczip')) {
    throw new Error('Unsupported file extension. Only .ifc and .ifczip files are allowed.');
  }
  if (!rawBuffer || rawBuffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (rawBuffer.length > 50 * 1024 * 1024) {
    throw new Error('File exceeds the 50 MB size limit.');
  }

  const sha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');

  if (lower.endsWith('.ifczip')) {
    // Verify ZIP magic bytes (PK)
    if (rawBuffer[0] !== 0x50 || rawBuffer[1] !== 0x4b) {
      throw new Error('Invalid .ifczip archive header.');
    }
    const zip = await JSZip.loadAsync(rawBuffer);
    const entries = Object.values(zip.files).filter(
      (f) => !f.dir && f.name.toLowerCase().endsWith('.ifc') && !f.name.includes('..')
    );
    if (entries.length === 0) {
      throw new Error('No valid .ifc file found inside .ifczip archive.');
    }
    const extracted = await entries[0].async('uint8array');
    if (extracted.length > 100 * 1024 * 1024) {
      throw new Error('Decompressed IFC model exceeds 100 MB limit.');
    }
    validateStepHeader(extracted);
    return { ifcBuffer: extracted, sha256 };
  }

  const bytes = new Uint8Array(rawBuffer);
  validateStepHeader(bytes);
  return { ifcBuffer: bytes, sha256 };
}

function validateStepHeader(bytes: Uint8Array): void {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 1024));
  if (!head.includes('ISO-10303-21')) {
    throw new Error('Invalid IFC file: missing ISO-10303-21 STEP header.');
  }
}

function transformPoint(
  x: number,
  y: number,
  z: number,
  m: number[]
): [number, number, number] {
  // web-ifc flatTransformation is column-major 4x4
  const tx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const ty = m[1] * x + m[5] * y + m[9] * z + m[13];
  const tz = m[2] * x + m[6] * y + m[10] * z + m[14];
  return [tx, ty, tz];
}

function readIfcString(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && 'value' in val && val.value !== null && val.value !== undefined) {
    return String(val.value);
  }
  return '';
}

export async function parseIfcModel(
  ifcBytes: Uint8Array,
  sha256: string
): Promise<IfcProcessingResult> {
  const api = await getIfcApi();
  let modelID = -1;

  try {
    modelID = api.OpenModel(ifcBytes, {
      COORDINATE_TO_ORIGIN: true,
      CIRCLE_SEGMENTS: 12,
    });
    if (modelID < 0) {
      throw new Error('web-ifc failed to open the IFC model.');
    }

    const schema = api.GetModelSchema(modelID) || 'UNKNOWN';

    // Extract spatial hierarchy & map element expressIDs to storey names
    const elementStoreyMap = new Map<number, string>();
    const storeysSet = new Set<string>();
    let spatialSummary: SpatialNodeSummary | null = null;

    try {
      const tree = await api.properties.getSpatialStructure(modelID, false);
      const walkSpatial = (node: any, currentStorey: string): SpatialNodeSummary => {
        let name = '';
        try {
          const line = api.GetLine(modelID, node.expressID);
          name = readIfcString(line?.Name) || readIfcString(line?.LongName) || node.type || `#${node.expressID}`;
        } catch {
          name = node.type || `#${node.expressID}`;
        }

        let nextStorey = currentStorey;
        if ((node.type || '').toUpperCase() === 'IFCBUILDINGSTOREY') {
          nextStorey = name;
          storeysSet.add(name);
        } else if (currentStorey && node.expressID) {
          elementStoreyMap.set(node.expressID, currentStorey);
        }

        const children = Array.isArray(node.children)
          ? node.children.map((ch: any) => walkSpatial(ch, nextStorey))
          : [];

        return {
          expressID: node.expressID,
          type: node.type,
          name,
          children,
        };
      };

      if (tree) {
        spatialSummary = walkSpatial(tree, 'Unassigned');
      }
    } catch {
      // Spatial structure optional in partial models
    }

    // Extract geometry & bounding boxes via StreamAllMeshes
    const elementMap = new Map<number, ParsedIfcElement>();
    let totalBufferFloats = 0;
    const MAX_STORED_FLOATS = 250000; // cap stored vertex arrays so large models remain snappy

    api.StreamAllMeshes(modelID, (mesh) => {
      const expressID = mesh.expressID;
      let line: any = null;
      let entityType = 'IFC_ELEMENT';
      try {
        line = api.GetLine(modelID, expressID);
        const typeCode = api.GetLineType(modelID, expressID);
        entityType = api.GetNameFromTypeCode(typeCode) || 'IFC_ELEMENT';
      } catch {
        // ignore missing line metadata
      }

      const globalId = readIfcString(line?.GlobalId) || `EXP_${expressID}`;
      const name = readIfcString(line?.Name) || readIfcString(line?.ObjectType) || `${entityType} #${expressID}`;

      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      let hasVertices = false;
      const meshBuffers: Array<{ positions: number[]; indices: number[]; matrix: number[] }> = [];

      const geomCount = mesh.geometries.size();
      for (let i = 0; i < geomCount; i++) {
        const placed = mesh.geometries.get(i);
        if (placed.geomType !== WebIFC.GEOM_TRIANGLES) continue;
        const geom = api.GetGeometry(modelID, placed.geometryExpressID);
        const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
        const inds = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
        const m = placed.flatTransformation;

        // web-ifc vertex stride is 6 floats: x, y, z, nx, ny, nz
        const positions: number[] = [];
        const storeThisMesh = totalBufferFloats + (verts.length / 6) * 3 < MAX_STORED_FLOATS;

        for (let v = 0; v < verts.length; v += 6) {
          const [tx, ty, tz] = transformPoint(verts[v], verts[v + 1], verts[v + 2], m);
          if (tx < minX) minX = tx;
          if (ty < minY) minY = ty;
          if (tz < minZ) minZ = tz;
          if (tx > maxX) maxX = tx;
          if (ty > maxY) maxY = ty;
          if (tz > maxZ) maxZ = tz;
          hasVertices = true;
          if (storeThisMesh) {
            positions.push(
              Number(verts[v].toFixed(4)),
              Number(verts[v + 1].toFixed(4)),
              Number(verts[v + 2].toFixed(4))
            );
          }
        }

        if (storeThisMesh && positions.length > 0 && inds.length > 0) {
          totalBufferFloats += positions.length;
          meshBuffers.push({
            positions,
            indices: Array.from(inds),
            matrix: Array.from(m),
          });
        }
        if (typeof (geom as any).delete === 'function') (geom as any).delete();
      }

      const bbox: BoundingBox3D | null = hasVertices
        ? {
            minX: Number(minX.toFixed(4)),
            minY: Number(minY.toFixed(4)),
            minZ: Number(minZ.toFixed(4)),
            maxX: Number(maxX.toFixed(4)),
            maxY: Number(maxY.toFixed(4)),
            maxZ: Number(maxZ.toFixed(4)),
          }
        : null;

      const dimensions = bbox
        ? {
            width: Number((bbox.maxX - bbox.minX).toFixed(3)),
            height: Number((bbox.maxY - bbox.minY).toFixed(3)),
            depth: Number((bbox.maxZ - bbox.minZ).toFixed(3)),
          }
        : null;

      const center = bbox
        ? {
            x: Number(((bbox.minX + bbox.maxX) / 2).toFixed(3)),
            y: Number(((bbox.minY + bbox.maxY) / 2).toFixed(3)),
            z: Number(((bbox.minZ + bbox.maxZ) / 2).toFixed(3)),
          }
        : null;

      const props: Record<string, string | number | boolean> = {};
      if (readIfcString(line?.Description)) props.Description = readIfcString(line.Description);
      if (readIfcString(line?.ObjectType)) props.ObjectType = readIfcString(line.ObjectType);
      if (readIfcString(line?.Tag)) props.Tag = readIfcString(line.Tag);

      const category = classifyIfcElement(entityType, name, props);

      elementMap.set(expressID, {
        id: `el_${expressID}_${globalId}`,
        expressID,
        globalId,
        name,
        entityType,
        category,
        storey: elementStoreyMap.get(expressID) || 'Unassigned',
        hasGeometry: hasVertices,
        bbox,
        dimensions,
        center,
        properties: props,
        meshBuffers: meshBuffers.length > 0 ? meshBuffers : undefined,
      });

      if (typeof (mesh as any).delete === 'function') (mesh as any).delete();
    });

    // Enrich properties from Psets for parsed elements (cap at 500 elements for fast server turnaround)
    let psetCount = 0;
    for (const el of elementMap.values()) {
      if (psetCount >= 500) break;
      try {
        const psets = await api.properties.getPropertySets(modelID, el.expressID, true, true);
        for (const pset of psets) {
          if (Array.isArray(pset.HasProperties)) {
            for (const prop of pset.HasProperties) {
              const pName = readIfcString(prop?.Name);
              const pVal = prop?.NominalValue?.value;
              if (pName && pVal !== undefined && pVal !== null) {
                el.properties[pName] = typeof pVal === 'boolean' || typeof pVal === 'number' ? pVal : String(pVal);
              }
            }
          }
        }
        // Re-classify with enriched properties if initially Unclassified
        if (el.category === 'Unclassified') {
          el.category = classifyIfcElement(el.entityType, el.name, el.properties);
        }
        psetCount++;
      } catch {
        // ignore pset extraction issues on individual elements
      }
    }

    // Also inspect non-geometric IfcElement lines if no meshes or partial model
    const allEntityTypes = api.GetIfcEntityList(modelID);
    for (const typeCode of allEntityTypes) {
      if (!api.IsIfcElement(typeCode)) continue;
      const ids = api.GetLineIDsWithType(modelID, typeCode);
      const count = ids.size();
      const typeName = api.GetNameFromTypeCode(typeCode) || 'IFC_ELEMENT';
      for (let i = 0; i < count; i++) {
        const eid = ids.get(i);
        if (elementMap.has(eid)) continue;
        // Skip spatial / opening elements that aren't physical building elements
        const upper = typeName.toUpperCase();
        if (
          upper === 'IFCOPENINGELEMENT' ||
          upper === 'IFCSITE' ||
          upper === 'IFCBUILDING' ||
          upper === 'IFCBUILDINGSTOREY' ||
          upper === 'IFCSPACE'
        ) {
          continue;
        }
        let line: any = null;
        try {
          line = api.GetLine(modelID, eid);
        } catch {
          continue;
        }
        const globalId = readIfcString(line?.GlobalId) || `EXP_${eid}`;
        const name = readIfcString(line?.Name) || `${typeName} #${eid}`;
        const props: Record<string, string | number | boolean> = {};
        if (readIfcString(line?.ObjectType)) props.ObjectType = readIfcString(line.ObjectType);
        elementMap.set(eid, {
          id: `el_${eid}_${globalId}`,
          expressID: eid,
          globalId,
          name,
          entityType: typeName,
          category: classifyIfcElement(typeName, name, props),
          storey: elementStoreyMap.get(eid) || 'Unassigned',
          hasGeometry: false,
          bbox: null,
          dimensions: null,
          center: null,
          properties: props,
        });
      }
    }

    const elements = Array.from(elementMap.values());
    if (elements.length === 0) {
      throw new Error('IFC model parsed, but no building or MEP elements were found.');
    }

    const byCategory: Record<MepCategory, number> = {
      Mechanical: 0,
      Electrical: 0,
      Plumbing: 0,
      Structural: 0,
      Unclassified: 0,
    };
    let elementsWithGeometry = 0;

    for (const el of elements) {
      byCategory[el.category] = (byCategory[el.category] || 0) + 1;
      if (el.hasGeometry) elementsWithGeometry++;
    }

    return {
      schema,
      sha256,
      byteSize: ifcBytes.byteLength,
      spatialStructure: spatialSummary,
      storeys: Array.from(storeysSet),
      elements,
      summary: {
        totalElements: elements.length,
        elementsWithGeometry,
        byCategory,
        storeyCount: storeysSet.size,
      },
    };
  } finally {
    if (modelID >= 0 && api.IsModelOpen(modelID)) {
      api.CloseModel(modelID);
    }
  }
}

/**
 * Generates a real, valid ISO-10303-21 IFC4 STEP file containing sample MEP + Structural
 * components with real extruded solid geometries (some intentionally intersecting so
 * the bounding-box clash engine detects real overlaps when tested).
 */
export function generateSampleIfcContent(): string {
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0]'),'2;1');
FILE_NAME('MEP_ClashGuard_Sample_Coordination.ifc','2026-01-15T10:00:00',('MEP ClashGuard Sample'),('BIM Demo'),'IfcOpenShell','MEP ClashGuard','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPERSON($,$,'Demo Engineer',$,$,$,$,$);
#2=IFCORGANIZATION($,'MEP ClashGuard Demo',$,$,$);
#3=IFCPERSONANDORGANIZATION(#1,#2,$);
#4=IFCAPPLICATION(#2,'1.0','MEP ClashGuard','CG');
#5=IFCOWNERHISTORY(#3,#4,$,.NOCHANGE.,$,#3,#4,1736935200);
#6=IFCDIRECTION((1.,0.,0.));
#7=IFCDIRECTION((0.,1.,0.));
#8=IFCDIRECTION((0.,0.,1.));
#9=IFCCARTESIANPOINT((0.,0.,0.));
#10=IFCAXIS2PLACEMENT3D(#9,#8,#6);
#11=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#10,$);
#12=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#11,$,.MODEL_VIEW.,$);
#13=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#14=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#15=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#16=IFCUNITASSIGNMENT((#13,#14,#15));
#17=IFCPROJECT('0xSampleProj00000001',#5,'Sample MEP Coordination Building',$,$,$,$,(#11),#16);
#18=IFCLOCALPLACEMENT($,#10);
#19=IFCSITE('0xSampleSite00000001',#5,'Sample Site',$,$,#18,$,$,.ELEMENT.,$,$,$,$,$);
#20=IFCLOCALPLACEMENT(#18,#10);
#21=IFCBUILDING('0xSampleBldg00000001',#5,'Coordination Wing A',$,$,#20,$,$,.ELEMENT.,$,$,$);
#22=IFCCARTESIANPOINT((0.,0.,0.));
#23=IFCAXIS2PLACEMENT3D(#22,#8,#6);
#24=IFCLOCALPLACEMENT(#20,#23);
#25=IFCBUILDINGSTOREY('0xSampleLvl010000001',#5,'Level 01',$,$,#24,$,$,.ELEMENT.,0.);
#26=IFCCARTESIANPOINT((0.,0.,4.));
#27=IFCAXIS2PLACEMENT3D(#26,#8,#6);
#28=IFCLOCALPLACEMENT(#20,#27);
#29=IFCBUILDINGSTOREY('0xSampleLvl020000001',#5,'Level 02',$,$,#28,$,$,.ELEMENT.,4.);
#30=IFCRELAGGREGATES('0xRelAgg000000000001',#5,$,$,#17,(#19));
#31=IFCRELAGGREGATES('0xRelAgg000000000002',#5,$,$,#19,(#21));
#32=IFCRELAGGREGATES('0xRelAgg000000000003',#5,$,$,#21,(#25,#29));

/* Element 1: Mechanical HVAC Supply Duct along X (y=2.0, z=2.8) */
#40=IFCCARTESIANPOINT((0.,2.0,2.8));
#41=IFCAXIS2PLACEMENT3D(#40,#8,#6);
#42=IFCLOCALPLACEMENT(#24,#41);
#43=IFCCARTESIANPOINT((0.,0.));
#44=IFCAXIS2PLACEMENT2D(#43,$);
#45=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,10.0,0.6);
#46=IFCEXTRUDEDAREASOLID(#45,#10,#8,0.45);
#47=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#46));
#48=IFCPRODUCTDEFINITIONSHAPE($,$,(#47));
#49=IFCDUCTSEGMENT('1SampleDuct000000001',#5,'HVAC Supply Duct 600x450','Main supply trunk',$,#42,#48,$,.RIGIDSEGMENT.);

/* Element 2: Plumbing Chilled Water Pipe crossing Duct at x=2.0, z=2.9 (CLASH with Duct #49) */
#50=IFCCARTESIANPOINT((2.0,0.,2.9));
#51=IFCAXIS2PLACEMENT3D(#50,#8,#6);
#52=IFCLOCALPLACEMENT(#24,#51);
#53=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,0.22,8.0);
#54=IFCEXTRUDEDAREASOLID(#53,#10,#8,0.22);
#55=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#54));
#56=IFCPRODUCTDEFINITIONSHAPE($,$,(#55));
#57=IFCPIPESEGMENT('2SamplePipe000000002',#5,'Chilled Water Pipe DN200','Riser cross-branch',$,#52,#56,$,.RIGIDSEGMENT.);

/* Element 3: Electrical Cable Tray colliding with Pipe & Duct near x=3.2, y=2.1, z=3.0 (CLASH) */
#60=IFCCARTESIANPOINT((3.2,2.1,3.0));
#61=IFCAXIS2PLACEMENT3D(#60,#8,#6);
#62=IFCLOCALPLACEMENT(#24,#61);
#63=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,0.5,6.0);
#64=IFCEXTRUDEDAREASOLID(#63,#10,#8,0.12);
#65=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#64));
#66=IFCPRODUCTDEFINITIONSHAPE($,$,(#65));
#67=IFCCABLECARRIERSEGMENT('3SampleTray000000003',#5,'Main Power Cable Tray 500x120','400V feeder',$,#62,#66,$,.CABLETRAYSEGMENT.);

/* Element 4: Plumbing Fire Sprinkler Valve on Level 02 (no clash) */
#70=IFCCARTESIANPOINT((-4.0,-3.0,2.5));
#71=IFCAXIS2PLACEMENT3D(#70,#8,#6);
#72=IFCLOCALPLACEMENT(#28,#71);
#73=IFCCIRCLEPROFILEDEF(.AREA.,$,#44,0.25);
#74=IFCEXTRUDEDAREASOLID(#73,#10,#8,0.4);
#75=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#74));
#76=IFCPRODUCTDEFINITIONSHAPE($,$,(#75));
#77=IFCVALVE('4SampleValv000000004',#5,'Fire Zone Control Valve DN150','Sprinkler zone isolation',$,#72,#76,$,.ISOLATING.);

/* Element 5: Mechanical Air Terminal on Level 02 overlapping with Electrical Conduit */
#80=IFCCARTESIANPOINT((1.0,-2.5,2.7));
#81=IFCAXIS2PLACEMENT3D(#80,#8,#6);
#82=IFCLOCALPLACEMENT(#28,#81);
#83=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,1.2,1.2);
#84=IFCEXTRUDEDAREASOLID(#83,#10,#8,0.35);
#85=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#84));
#86=IFCPRODUCTDEFINITIONSHAPE($,$,(#85));
#87=IFCAIRTERMINAL('5SampleDiff000000005',#5,'Supply Air Diffuser 1200x1200','Ceiling diffuser',$,#82,#86,$,.DIFFUSER.);

/* Element 6: Electrical Conduit crossing Air Terminal on Level 02 (CLASH with #87) */
#90=IFCCARTESIANPOINT((1.1,-3.5,2.75));
#91=IFCAXIS2PLACEMENT3D(#90,#8,#6);
#92=IFCLOCALPLACEMENT(#28,#91);
#93=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,0.18,4.0);
#94=IFCEXTRUDEDAREASOLID(#93,#10,#8,0.18);
#95=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#94));
#96=IFCPRODUCTDEFINITIONSHAPE($,$,(#95));
#97=IFCCABLESEGMENT('6SampleCond000000006',#5,'Lighting Busway Conduit','Level 02 lighting',$,#92,#96,$,.CABLESEGMENT.);

/* Element 7: Structural Concrete Beam for spatial context */
#100=IFCCARTESIANPOINT((-6.0,4.0,3.4));
#101=IFCAXIS2PLACEMENT3D(#100,#8,#6);
#102=IFCLOCALPLACEMENT(#24,#101);
#103=IFCRECTANGLEPROFILEDEF(.AREA.,$,#44,14.0,0.5);
#104=IFCEXTRUDEDAREASOLID(#103,#10,#8,0.7);
#105=IFCSHAPEREPRESENTATION(#12,'Body','SweptSolid',(#104));
#106=IFCPRODUCTDEFINITIONSHAPE($,$,(#105));
#107=IFCBEAM('7SampleBeam000000007',#5,'Structural RC Beam B-104','Primary girder',$,#102,#106,$,.BEAM.);

#110=IFCRELCONTAINEDINSPATIALSTRUCTURE('0xRelSp0000000000001',#5,$,$,(#49,#57,#67,#107),#25);
#111=IFCRELCONTAINEDINSPATIALSTRUCTURE('0xRelSp0000000000002',#5,$,$,(#77,#87,#97),#29);
ENDSEC;
END-ISO-10303-21;
`;
}
