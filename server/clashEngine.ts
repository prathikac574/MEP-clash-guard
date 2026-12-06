import type { BoundingBox3D, MepCategory, ParsedIfcElement } from './ifcService.ts';

export type ClashSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface DetectedClashCandidate {
  id: string;
  clashRunId: string;
  projectId: string;
  modelId: string;
  ownerId: string;
  elementAId: string;
  elementAGlobalId: string;
  elementAName: string;
  elementACategory: MepCategory;
  elementBId: string;
  elementBGlobalId: string;
  elementBName: string;
  elementBCategory: MepCategory;
  pairType: string;
  location: string;
  clashCenter: { x: number; y: number; z: number };
  intersectionBox: BoundingBox3D;
  overlapVolume: number;
  maxPenetration: number;
  severity: ClashSeverity;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Ignored';
  detectionMethod: 'AABB_BOUNDING_BOX_APPROXIMATION';
  detectionDate: string;
}

const MEP_CATEGORIES: Set<MepCategory> = new Set(['Mechanical', 'Electrical', 'Plumbing']);

function isEligiblePair(catA: MepCategory, catB: MepCategory): boolean {
  // Supports Mechanical vs Mechanical, Mechanical vs Electrical, Mechanical vs Plumbing,
  // Electrical vs Electrical, Electrical vs Plumbing, Plumbing vs Plumbing.
  return MEP_CATEGORIES.has(catA) && MEP_CATEGORIES.has(catB);
}

function assignPreliminarySeverity(
  maxPenetration: number,
  overlapVolume: number,
  catA: MepCategory,
  catB: MepCategory
): ClashSeverity {
  const crossDiscipline = catA !== catB;
  if (maxPenetration >= 0.15 || (crossDiscipline && overlapVolume >= 0.015)) {
    return 'Critical';
  }
  if (maxPenetration >= 0.06 || crossDiscipline) {
    return 'High';
  }
  if (maxPenetration >= 0.02) {
    return 'Medium';
  }
  return 'Low';
}

export function detectBoundingBoxClashes(params: {
  elements: ParsedIfcElement[];
  projectId: string;
  modelId: string;
  ownerId: string;
  clashRunId: string;
  toleranceMeters?: number;
}): {
  clashes: DetectedClashCandidate[];
  eligibleElementsCount: number;
  pairsEvaluated: number;
} {
  const { elements, projectId, modelId, ownerId, clashRunId, toleranceMeters = 0.001 } = params;

  // Filter strictly to MEP elements that have extracted geometric bounding boxes
  const eligible = elements
    .filter((el) => el.hasGeometry && el.bbox !== null && MEP_CATEGORIES.has(el.category))
    .sort((a, b) => a.bbox!.minX - b.bbox!.minX); // Sweep-and-prune on X axis

  const clashes: DetectedClashCandidate[] = [];
  let pairsEvaluated = 0;
  const now = new Date().toISOString();

  for (let i = 0; i < eligible.length; i++) {
    const a = eligible[i];
    const boxA = a.bbox!;

    for (let j = i + 1; j < eligible.length; j++) {
      const b = eligible[j];
      const boxB = b.bbox!;

      // Sweep-and-prune early exit along sorted X axis
      if (boxB.minX >= boxA.maxX - toleranceMeters) {
        break;
      }

      if (!isEligiblePair(a.category, b.category)) continue;
      if (a.globalId === b.globalId) continue;

      pairsEvaluated++;

      const minX = Math.max(boxA.minX, boxB.minX);
      const maxX = Math.min(boxA.maxX, boxB.maxX);
      const minY = Math.max(boxA.minY, boxB.minY);
      const maxY = Math.min(boxA.maxY, boxB.maxY);
      const minZ = Math.max(boxA.minZ, boxB.minZ);
      const maxZ = Math.min(boxA.maxZ, boxB.maxZ);

      const ox = maxX - minX;
      const oy = maxY - minY;
      const oz = maxZ - minZ;

      if (ox > toleranceMeters && oy > toleranceMeters && oz > toleranceMeters) {
        const overlapVolume = Number((ox * oy * oz).toFixed(6));
        const maxPenetration = Number(Math.min(ox, oy, oz).toFixed(4));
        const cx = Number(((minX + maxX) / 2).toFixed(3));
        const cy = Number(((minY + maxY) / 2).toFixed(3));
        const cz = Number(((minZ + maxZ) / 2).toFixed(3));

        const storeyLabel =
          a.storey && a.storey !== 'Unassigned'
            ? a.storey
            : b.storey && b.storey !== 'Unassigned'
              ? b.storey
              : 'Model Space';

        const orderedCats = [a.category, b.category].sort();
        const pairType = `${orderedCats[0]} vs ${orderedCats[1]}`;

        clashes.push({
          id: `CL-${String(clashes.length + 1).padStart(4, '0')}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
          clashRunId,
          projectId,
          modelId,
          ownerId,
          elementAId: a.id,
          elementAGlobalId: a.globalId,
          elementAName: a.name,
          elementACategory: a.category,
          elementBId: b.id,
          elementBGlobalId: b.globalId,
          elementBName: b.name,
          elementBCategory: b.category,
          pairType,
          location: `${storeyLabel} (${cx}m, ${cy}m, ${cz}m)`,
          clashCenter: { x: cx, y: cy, z: cz },
          intersectionBox: {
            minX: Number(minX.toFixed(4)),
            minY: Number(minY.toFixed(4)),
            minZ: Number(minZ.toFixed(4)),
            maxX: Number(maxX.toFixed(4)),
            maxY: Number(maxY.toFixed(4)),
            maxZ: Number(maxZ.toFixed(4)),
          },
          overlapVolume,
          maxPenetration,
          severity: assignPreliminarySeverity(maxPenetration, overlapVolume, a.category, b.category),
          status: 'Open',
          detectionMethod: 'AABB_BOUNDING_BOX_APPROXIMATION',
          detectionDate: now,
        });
      }
    }
  }

  return {
    clashes,
    eligibleElementsCount: eligible.length,
    pairsEvaluated,
  };
}
