import { GSplatData, Vec3 } from 'playcanvas';
import { ElementType } from './element';
import { Splat } from './splat';
import { State } from './splat-state';

/**
 * K-Means clustering for Gaussian Splatting data
 * Ported from Python kmeans_gaussian_splatting_voxel.py
 */

interface VoxelGrid {
    centers: Float32Array; // flattened array of [x, y, z] for each voxel
    pointToVoxelIdx: Uint32Array; // maps point index to voxel index
    numVoxels: number;
}

interface ClusterResult {
    labels: Uint32Array; // cluster label for each point
    clusterCenters: Float32Array; // cluster center positions
    numClusters: number;
}

/**
 * Create a voxel grid from point positions
 */
function createVoxelGrid(positions: Float32Array, voxelSize: number): VoxelGrid {
    const numPoints = positions.length / 3;
    
    // Compute bounding box
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    
    for (let i = 0; i < numPoints; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, z);
    }
    
    const minCoords = new Vec3(minX, minY, minZ);
    
    // Compute voxel coordinates for each point
    const pointToVoxel = new Int32Array(numPoints * 3);
    const voxelMap = new Map<string, number>();
    const voxelCenters: number[] = [];
    
    for (let i = 0; i < numPoints; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        
        const voxelX = Math.floor((x - minCoords.x) / voxelSize);
        const voxelY = Math.floor((y - minCoords.y) / voxelSize);
        const voxelZ = Math.floor((z - minCoords.z) / voxelSize);
        
        const key = `${voxelX},${voxelY},${voxelZ}`;
        
        let voxelIdx = voxelMap.get(key);
        if (voxelIdx === undefined) {
            voxelIdx = voxelMap.size;
            voxelMap.set(key, voxelIdx);
            
            // Compute voxel center
            const centerX = (voxelX + 0.5) * voxelSize + minCoords.x;
            const centerY = (voxelY + 0.5) * voxelSize + minCoords.y;
            const centerZ = (voxelZ + 0.5) * voxelSize + minCoords.z;
            
            voxelCenters.push(centerX, centerY, centerZ);
        }
        
        pointToVoxel[i * 3] = voxelX;
        pointToVoxel[i * 3 + 1] = voxelY;
        pointToVoxel[i * 3 + 2] = voxelZ;
    }
    
    // Create point to voxel index mapping
    const pointToVoxelIdx = new Uint32Array(numPoints);
    const voxelKeyToIdx = new Map<string, number>();
    let voxelIdx = 0;
    
    for (let i = 0; i < numPoints; i++) {
        const voxelX = pointToVoxel[i * 3];
        const voxelY = pointToVoxel[i * 3 + 1];
        const voxelZ = pointToVoxel[i * 3 + 2];
        const key = `${voxelX},${voxelY},${voxelZ}`;
        
        if (!voxelKeyToIdx.has(key)) {
            voxelKeyToIdx.set(key, voxelIdx++);
        }
        pointToVoxelIdx[i] = voxelKeyToIdx.get(key)!;
    }
    
    return {
        centers: new Float32Array(voxelCenters),
        pointToVoxelIdx,
        numVoxels: voxelMap.size
    };
}

/**
 * Generate distinct, vibrant colors for clusters using optimized HSV color space
 * Ensures maximum color distinction and visibility
 */
export function generateClusterColors(nClusters: number): Float32Array {
    const colors = new Float32Array(nClusters * 3);
    
    // Predefined vibrant color palette for small numbers of clusters
    const vibrantPalette = [
        [1.0, 0.0, 0.0],     // Red
        [0.0, 1.0, 0.0],     // Green
        [0.0, 0.0, 1.0],     // Blue
        [1.0, 1.0, 0.0],     // Yellow
        [1.0, 0.0, 1.0],     // Magenta
        [0.0, 1.0, 1.0],     // Cyan
        [1.0, 0.5, 0.0],     // Orange
        [0.5, 0.0, 1.0],     // Purple
        [1.0, 0.75, 0.8],    // Pink
        [0.0, 0.5, 0.0],     // Dark Green
        [0.5, 0.5, 0.0],     // Olive
        [0.0, 0.5, 0.5],     // Teal
        [0.5, 0.0, 0.5],     // Dark Magenta
        [0.8, 0.2, 0.2],     // Dark Red
        [0.2, 0.2, 0.8],     // Dark Blue
        [0.8, 0.8, 0.2],     // Gold
    ];
    
    // Use predefined palette for small cluster counts
    if (nClusters <= vibrantPalette.length) {
        for (let i = 0; i < nClusters; i++) {
            colors[i * 3] = vibrantPalette[i][0];
            colors[i * 3 + 1] = vibrantPalette[i][1];
            colors[i * 3 + 2] = vibrantPalette[i][2];
        }
        return colors;
    }
    
    // For larger cluster counts, use optimized HSV distribution
    for (let i = 0; i < nClusters; i++) {
        // Distribute hues evenly around the color wheel
        const hue = i / nClusters;
        
        // Use high saturation for vibrant colors (0.85-1.0)
        const saturation = 0.85 + (i % 4) * 0.05;
        
        // Use high brightness for visibility (0.8-1.0)
        const value = 0.8 + (i % 3) * 0.1;
        
        // HSV to RGB conversion
        const c = value * saturation;
        const x = c * (1 - Math.abs((hue * 6) % 2 - 1));
        const m = value - c;
        
        let r = 0, g = 0, b = 0;
        const h = hue * 6;
        if (h < 1) {
            r = c; g = x; b = 0;
        } else if (h < 2) {
            r = x; g = c; b = 0;
        } else if (h < 3) {
            r = 0; g = c; b = x;
        } else if (h < 4) {
            r = 0; g = x; b = c;
        } else if (h < 5) {
            r = x; g = 0; b = c;
        } else {
            r = c; g = 0; b = x;
        }
        
        // Ensure colors are in [0, 1] range and are vibrant
        colors[i * 3] = Math.max(0, Math.min(1, r + m));
        colors[i * 3 + 1] = Math.max(0, Math.min(1, g + m));
        colors[i * 3 + 2] = Math.max(0, Math.min(1, b + m));
    }
    
    return colors;
}

/**
 * Calculate Euclidean distance squared between two points
 */
function distanceSquared(a: Float32Array, aIdx: number, b: Float32Array, bIdx: number): number {
    const dx = a[aIdx * 3] - b[bIdx * 3];
    const dy = a[aIdx * 3 + 1] - b[bIdx * 3 + 1];
    const dz = a[aIdx * 3 + 2] - b[bIdx * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
}

/**
 * K-Means clustering algorithm
 */
function kmeans(
    points: Float32Array,
    numPoints: number,
    nClusters: number,
    maxIterations: number = 300,
    randomSeed: number = 42
): ClusterResult {
    // Initialize random number generator with seed
    let seed = randomSeed;
    const random = () => {
        seed = (seed * 9301 + 49297) % 233280;
        return seed / 233280;
    };
    
    // Initialize cluster centers randomly
    const clusterCenters = new Float32Array(nClusters * 3);
    
    // Select random points as initial centers
    for (let i = 0; i < nClusters; i++) {
        const idx = Math.floor(random() * numPoints);
        clusterCenters[i * 3] = points[idx * 3];
        clusterCenters[i * 3 + 1] = points[idx * 3 + 1];
        clusterCenters[i * 3 + 2] = points[idx * 3 + 2];
    }
    
    const labels = new Uint32Array(numPoints);
    const clusterSums = new Float32Array(nClusters * 3);
    const clusterCounts = new Uint32Array(nClusters);
    
    for (let iter = 0; iter < maxIterations; iter++) {
        // Assignment step: assign each point to nearest cluster
        let changed = false;
        
        // Reset cluster sums and counts
        clusterSums.fill(0);
        clusterCounts.fill(0);
        
        for (let i = 0; i < numPoints; i++) {
            let minDist = Infinity;
            let nearestCluster = 0;
            
            // Find nearest cluster center
            for (let c = 0; c < nClusters; c++) {
                const dist = distanceSquared(points, i, clusterCenters, c);
                if (dist < minDist) {
                    minDist = dist;
                    nearestCluster = c;
                }
            }
            
            if (labels[i] !== nearestCluster) {
                changed = true;
            }
            labels[i] = nearestCluster;
            
            // Accumulate for new center calculation
            clusterSums[nearestCluster * 3] += points[i * 3];
            clusterSums[nearestCluster * 3 + 1] += points[i * 3 + 1];
            clusterSums[nearestCluster * 3 + 2] += points[i * 3 + 2];
            clusterCounts[nearestCluster]++;
        }
        
        // Update step: recalculate cluster centers
        for (let c = 0; c < nClusters; c++) {
            if (clusterCounts[c] > 0) {
                clusterCenters[c * 3] = clusterSums[c * 3] / clusterCounts[c];
                clusterCenters[c * 3 + 1] = clusterSums[c * 3 + 1] / clusterCounts[c];
                clusterCenters[c * 3 + 2] = clusterSums[c * 3 + 2] / clusterCounts[c];
            }
        }
        
        // Check for convergence
        if (!changed) {
            break;
        }
    }
    
    return {
        labels,
        clusterCenters,
        numClusters: nClusters
    };
}

/**
 * Apply K-Means clustering to a splat
 */
export async function applyKMeansClustering(
    splat: Splat,
    nClusters: number,
    voxelSize: number | null = null,
    maxIterations: number = 300,
    randomSeed: number = 42,
    progressCallback?: (progress: number, message: string) => void
): Promise<void> {
    const splatData = splat.splatData;
    const numPoints = splatData.numSplats;
    
    if (progressCallback) {
        progressCallback(0.1, 'Extracting positions...');
    }
    
    // Extract positions
    const x = splatData.getProp('x') as Float32Array;
    const y = splatData.getProp('y') as Float32Array;
    const z = splatData.getProp('z') as Float32Array;
    
    const positions = new Float32Array(numPoints * 3);
    for (let i = 0; i < numPoints; i++) {
        positions[i * 3] = x[i];
        positions[i * 3 + 1] = y[i];
        positions[i * 3 + 2] = z[i];
    }
    
    // Auto-determine voxel size if not provided
    if (voxelSize === null || voxelSize <= 0) {
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        
        for (let i = 0; i < numPoints; i++) {
            minX = Math.min(minX, positions[i * 3]);
            minY = Math.min(minY, positions[i * 3 + 1]);
            minZ = Math.min(minZ, positions[i * 3 + 2]);
            maxX = Math.max(maxX, positions[i * 3]);
            maxY = Math.max(maxY, positions[i * 3 + 1]);
            maxZ = Math.max(maxZ, positions[i * 3 + 2]);
        }
        
        const bboxSize = Math.sqrt(
            (maxX - minX) ** 2 + (maxY - minY) ** 2 + (maxZ - minZ) ** 2
        );
        voxelSize = bboxSize * 0.001;
    }
    
    if (progressCallback) {
        progressCallback(0.3, 'Creating voxel grid...');
    }
    
    // Create voxel grid for downsampling
    const voxelGrid = createVoxelGrid(positions, voxelSize);
    
    if (progressCallback) {
        progressCallback(0.5, `Running K-Means with ${nClusters} clusters...`);
    }
    
    // Run K-Means on voxel centers
    const voxelResult = kmeans(
        voxelGrid.centers,
        voxelGrid.numVoxels,
        nClusters,
        maxIterations,
        randomSeed
    );
    
    if (progressCallback) {
        progressCallback(0.8, 'Mapping cluster labels to points...');
    }
    
    // Map cluster labels from voxels to original points
    const pointLabels = new Uint32Array(numPoints);
    for (let i = 0; i < numPoints; i++) {
        const voxelIdx = voxelGrid.pointToVoxelIdx[i];
        pointLabels[i] = voxelResult.labels[voxelIdx];
    }
    
    if (progressCallback) {
        progressCallback(0.9, 'Applying cluster colors...');
    }
    
    // Generate cluster colors
    const clusterColors = generateClusterColors(nClusters);
    
    // Apply colors to splats based on cluster labels
    // Access storage directly to ensure we modify the actual data
    const vertexElement = splatData.getElement('vertex');
    const f_dc_0_prop = vertexElement.properties.find((p: any) => p.name === 'f_dc_0');
    const f_dc_1_prop = vertexElement.properties.find((p: any) => p.name === 'f_dc_1');
    const f_dc_2_prop = vertexElement.properties.find((p: any) => p.name === 'f_dc_2');
    
    if (!f_dc_0_prop || !f_dc_1_prop || !f_dc_2_prop) {
        throw new Error('Missing f_dc color properties in splat data');
    }
    
    const sh_dc_0 = f_dc_0_prop.storage as Float32Array;
    const sh_dc_1 = f_dc_1_prop.storage as Float32Array;
    const sh_dc_2 = f_dc_2_prop.storage as Float32Array;
    
    // Convert cluster colors to spherical harmonics DC format
    // colorFunc: v => 0.5 + v * SH_C0
    // Inverse: v => (color - 0.5) / SH_C0
    const SH_C0 = 0.28209479177387814;
    
    for (let i = 0; i < numPoints; i++) {
        const clusterId = pointLabels[i];
        const r = clusterColors[clusterId * 3];
        const g = clusterColors[clusterId * 3 + 1];
        const b = clusterColors[clusterId * 3 + 2];
        
        // Convert RGB [0-1] to SH DC format
        sh_dc_0[i] = (r - 0.5) / SH_C0;
        sh_dc_1[i] = (g - 0.5) / SH_C0;
        sh_dc_2[i] = (b - 0.5) / SH_C0;
    }
    
    // Force texture update by accessing the GSplatResource
    const gsplatResource = (splat.entity.gsplat.instance.resource as any);
    if (gsplatResource && gsplatResource.colorTexture) {
        // The texture should automatically reflect changes to the storage arrays
        // but we'll force a render to ensure it's visible
    }
    
    if (progressCallback) {
        progressCallback(1.0, 'Complete!');
    }
    
    // Store cluster labels and colors in the splat for later use
    (splat as any).clusterLabels = pointLabels;
    (splat as any).clusterColors = clusterColors;
    (splat as any).numClusters = nClusters;
    (splat as any).originalFilename = splat.filename || splat.name;

    // Trigger update
    splat.scene.forceRender = true;
    splat.scene.events.fire('splat.stateChanged', splat);
    
    // Also store cluster info in the original splat if it exists and is different
    // This allows removing clusters from the original file
    const filename = splat.filename || splat.name || '';
    if (filename.includes('_kmeans_') || filename.includes('kmeans')) {
        // Try to find the original splat
        const allSplats = splat.scene.getElementsByType(ElementType.splat) as Splat[];
        const baseName = filename.replace(/[_-]?kmeans[_-]?/gi, '').replace(/\.(ply|splat)$/i, '');
        for (const s of allSplats) {
            const sFilename = s.filename || s.name || '';
            const sBaseName = sFilename.replace(/\.(ply|splat)$/i, '');
            if (sBaseName === baseName && !sFilename.includes('kmeans') && s !== splat) {
                // Found original splat, store cluster labels there too
                // Note: This assumes the point indices match between the two splats
                (s as any).clusterLabels = pointLabels;
                (s as any).clusterColors = clusterColors;
                (s as any).numClusters = nClusters;
                break;
            }
        }
    }
}

/**
 * Remove a cluster by marking all points in that cluster as deleted (same as backspace delete)
 * This uses the same state-based deletion mechanism as the built-in delete function
 */
export function removeCluster(splat: Splat, clusterId: number, originalSplat?: Splat): void {
    // Find the original splat if not provided
    let targetSplat = originalSplat;
    if (!targetSplat) {
        const filename = splat.filename || splat.name || '';
        if (filename.includes('_kmeans_') || filename.includes('kmeans')) {
            // Find the original splat
            const baseName = filename.replace(/[_-]?kmeans[_-]?/gi, '').replace(/\.(ply|splat)$/i, '');
            const allSplats = splat.scene.getElementsByType(ElementType.splat) as Splat[];
            for (const s of allSplats) {
                const sFilename = s.filename || s.name || '';
                const sBaseName = sFilename.replace(/\.(ply|splat)$/i, '');
                if (sBaseName === baseName && !sFilename.includes('kmeans') && s !== splat) {
                    targetSplat = s;
                    break;
                }
            }
        } else {
            // Current splat is the original
            targetSplat = splat;
        }
    }

    if (!targetSplat) {
        targetSplat = splat;
    }

    // Get cluster labels from the target splat (or current splat if target doesn't have them)
    let clusterLabels = (targetSplat as any).clusterLabels as Uint32Array;
    if (!clusterLabels) {
        clusterLabels = (splat as any).clusterLabels as Uint32Array;
    }
    
    if (!clusterLabels) {
        throw new Error('No cluster labels found. Please apply K-Means clustering first.');
    }

    // Use the same deletion mechanism as DeleteSelectionOp
    // This marks points as deleted using the state flag, which makes them transparent
    const deleteClusterInSplat = (s: Splat, labels: Uint32Array) => {
        const splatData = s.splatData;
        const state = splatData.getProp('state') as Uint8Array;
        const numPoints = splatData.numSplats;
        
        // Mark all points in the cluster as deleted (same as backspace delete)
        const pointsToUpdate = Math.min(numPoints, labels.length);
        for (let i = 0; i < pointsToUpdate; i++) {
            if (labels[i] === clusterId) {
                // Set the deleted flag (same as DeleteSelectionOp does)
                state[i] = state[i] | State.deleted;
            }
        }
        
        // Update state texture and trigger render (same as DeleteSelectionOp)
        s.updateState(State.deleted);
    };

    // Delete cluster in target splat
    deleteClusterInSplat(targetSplat, clusterLabels);

    // Also delete cluster in current splat if it's different from the target
    if (splat !== targetSplat) {
        deleteClusterInSplat(splat, clusterLabels);
    }
}

