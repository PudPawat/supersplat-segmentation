import { GSplatData, Vec3 } from 'playcanvas';
import { ElementType } from './element';
import { Splat } from './splat';
import { State } from './splat-state';

/**
 * OPTIMIZED Denoising with Detailed Progress Reporting
 */

interface VoxelGrid {
    centers: Float32Array;
    gridCoords: Int32Array;
    pointToVoxelIdx: Uint32Array;
    numVoxels: number;
    voxelSize: number;
}

/**
 * Create a voxel grid from point positions
 */
function createVoxelGridFast(positions: Float32Array, voxelSize: number): VoxelGrid {
    const numPoints = positions.length / 3;
    
    // Compute bounding box
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    
    // Sample points for faster bounds calculation
    const stride = Math.max(1, Math.floor(numPoints / 10000));
    for (let i = 0; i < numPoints; i += stride) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
    }
    minX -= voxelSize; minY -= voxelSize; minZ -= voxelSize;
    
    const pointToVoxelIdx = new Uint32Array(numPoints);
    const voxelMap = new Map<string, number>();
    const voxelCenters: number[] = [];
    const voxelGridCoords: number[] = [];
    
    let vx = 0, vy = 0, vz = 0;
    let key = "";
    
    for (let i = 0; i < numPoints; i++) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        
        vx = Math.floor((x - minX) / voxelSize);
        vy = Math.floor((y - minY) / voxelSize);
        vz = Math.floor((z - minZ) / voxelSize);
        
        key = `${vx},${vy},${vz}`;
        
        let vIdx = voxelMap.get(key);
        if (vIdx === undefined) {
            vIdx = voxelMap.size;
            voxelMap.set(key, vIdx);
            
            voxelCenters.push(
                (vx + 0.5) * voxelSize + minX,
                (vy + 0.5) * voxelSize + minY,
                (vz + 0.5) * voxelSize + minZ
            );
            voxelGridCoords.push(vx, vy, vz);
        }
        pointToVoxelIdx[i] = vIdx;
    }
    
    return {
        centers: new Float32Array(voxelCenters),
        gridCoords: new Int32Array(voxelGridCoords),
        pointToVoxelIdx,
        numVoxels: voxelMap.size,
        voxelSize
    };
}

function distanceSquared(a: Float32Array, aIdx: number, b: Float32Array, bIdx: number): number {
    const ax = a[aIdx * 3], ay = a[aIdx * 3 + 1], az = a[aIdx * 3 + 2];
    const bx = b[bIdx * 3], by = b[bIdx * 3 + 1], bz = b[bIdx * 3 + 2];
    return (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2;
}

/**
 * OPTIMIZED DBSCAN with Detailed Progress
 */
async function dbscanOptimized(
    grid: VoxelGrid,
    eps: number,
    minSamples: number,
    progressCallback?: (progress: number, message: string) => void
): Promise<Int32Array> {
    const numVoxels = grid.numVoxels;
    const centers = grid.centers;
    const coords = grid.gridCoords;
    const labels = new Int32Array(numVoxels).fill(-1);
    const visited = new Uint8Array(numVoxels);
    
    let clusterId = 0;
    const epsSquared = eps * eps;

    // Build lookup map
    const coordToIdx = new Map<string, number>();
    for(let i=0; i<numVoxels; i++) {
        coordToIdx.set(`${coords[i*3]},${coords[i*3+1]},${coords[i*3+2]}`, i);
    }

    // Determine Search Radius and clamp for safety
    let searchRadius = Math.ceil(eps / grid.voxelSize);
    if (searchRadius > 4) {
        console.warn(`[Denoising] Clamping search radius from ${searchRadius} to 4 for performance.`);
        searchRadius = 4;
    }

    const getNeighbors = (pIdx: number): number[] => {
        const neighbors: number[] = [];
        const cx = coords[pIdx * 3];
        const cy = coords[pIdx * 3 + 1];
        const cz = coords[pIdx * 3 + 2];

        for (let x = -searchRadius; x <= searchRadius; x++) {
            for (let y = -searchRadius; y <= searchRadius; y++) {
                for (let z = -searchRadius; z <= searchRadius; z++) {
                    if (Math.abs(x) + Math.abs(y) + Math.abs(z) > searchRadius * 2) continue;

                    const key = `${cx + x},${cy + y},${cz + z}`;
                    const neighborIdx = coordToIdx.get(key);

                    if (neighborIdx !== undefined) {
                        if (distanceSquared(centers, pIdx, centers, neighborIdx) <= epsSquared) {
                            neighbors.push(neighborIdx);
                        }
                    }
                }
            }
        }
        return neighbors;
    };

    // Update progress every 500 items (balanced for smooth UI vs speed)
    const YIELD_INTERVAL = 500; 
    let processedCount = 0;

    for (let i = 0; i < numVoxels; i++) {
        if (visited[i]) continue;
        visited[i] = 1;

        const neighbors = getNeighbors(i);

        if (neighbors.length < minSamples) {
            labels[i] = -1;
        } else {
            labels[i] = clusterId;
            let seedIdx = 0;
            while(seedIdx < neighbors.length) {
                const q = neighbors[seedIdx];
                seedIdx++;

                if (visited[q]) {
                    if (labels[q] === -1) labels[q] = clusterId;
                    continue;
                }
                
                visited[q] = 1;
                labels[q] = clusterId;

                const qNeighbors = getNeighbors(q);
                if (qNeighbors.length >= minSamples) {
                    for(let k=0; k<qNeighbors.length; k++) {
                        neighbors.push(qNeighbors[k]);
                    }
                }
            }
            clusterId++;
        }

        processedCount++;
        if (processedCount % YIELD_INTERVAL === 0) {
            if (progressCallback) {
                // Calculate local percentage
                const localPct = (i / numVoxels) * 100;
                // Global progress bar maps 40% -> 60%
                const globalProgress = 0.4 + (i / numVoxels) * 0.2;
                
                progressCallback(
                    globalProgress, 
                    `Clustering: ${i.toLocaleString()} / ${numVoxels.toLocaleString()} voxels (${localPct.toFixed(1)}%)`
                );
            }
            await new Promise(r => setTimeout(r, 0));
        }
    }
    
    return labels;
}

/**
 * Apply denoising to a splat
 */
export async function applyDenoising(
    splat: Splat,
    eps: number = 0.02,
    minSamples: number = 3,
    filterSize: number = 1000,
    voxelSize: number | null = 0.01,
    useVoxelMask: boolean = true,
    progressCallback?: (progress: number, message: string) => void
): Promise<void> {
    const splatData = splat.splatData;
    const numPoints = splatData.numSplats;
    
    if (progressCallback) progressCallback(0.1, 'Extracting positions...');
    
    const x = splatData.getProp('x') as Float32Array;
    const y = splatData.getProp('y') as Float32Array;
    const z = splatData.getProp('z') as Float32Array;
    
    const positions = new Float32Array(numPoints * 3);
    for (let i = 0; i < numPoints; i++) {
        positions[i * 3] = x[i];
        positions[i * 3 + 1] = y[i];
        positions[i * 3 + 2] = z[i];
    }
    
    // Auto-determine voxel size
    if (voxelSize === null || voxelSize <= 0) {
        let minX = Infinity, maxX = -Infinity;
        for (let i = 0; i < numPoints; i+=100) { 
            const val = positions[i * 3];
            if (val < minX) minX = val;
            if (val > maxX) maxX = val;
        }
        voxelSize = (maxX - minX) * 0.005; 
        console.log(`[Denoising] Auto-calculated voxel size: ${voxelSize}`);
    }
    
    if (progressCallback) progressCallback(0.2, 'Creating voxel grid...');
    const voxelGrid = createVoxelGridFast(positions, voxelSize);
    
    if (progressCallback) progressCallback(0.4, `Preparing DBSCAN for ${voxelGrid.numVoxels.toLocaleString()} voxels...`);
    
    // Run Optimized DBSCAN
    const voxelLabels = await dbscanOptimized(
        voxelGrid,
        eps,
        minSamples,
        progressCallback
    );
    
    if (progressCallback) progressCallback(0.6, 'Mapping clusters to points...');

    // Map back to points (with detailed progress)
    const pointLabels = new Int32Array(numPoints);
    const clusterCounts = new Map<number, number>();
    const BATCH_SIZE = 50000;
    
    for (let i = 0; i < numPoints; i += BATCH_SIZE) {
        const end = Math.min(i + BATCH_SIZE, numPoints);
        for (let j = i; j < end; j++) {
            const vIdx = voxelGrid.pointToVoxelIdx[j];
            const lbl = voxelLabels[vIdx];
            pointLabels[j] = lbl;
            if (lbl !== -1) {
                clusterCounts.set(lbl, (clusterCounts.get(lbl) || 0) + 1);
            }
        }
        
        if (progressCallback) {
            const localPct = (i / numPoints) * 100;
            const globalProgress = 0.6 + (i / numPoints) * 0.2; // 60% -> 80%
            progressCallback(
                globalProgress, 
                `Mapping: ${i.toLocaleString()} / ${numPoints.toLocaleString()} points (${localPct.toFixed(1)}%)`
            );
        }
        await new Promise(r => setTimeout(r, 0));
    }

    const keptClusters = new Set<number>();
    for (const [id, count] of clusterCounts) {
        if (count >= filterSize) keptClusters.add(id);
    }
    
    if (keptClusters.size === 0) {
        throw new Error(`No clusters found larger than ${filterSize}. Largest was ${Math.max(...clusterCounts.values())}.`);
    }

    if (progressCallback) progressCallback(0.8, 'Finalizing selection...');

    const state = splatData.getProp('state') as Uint8Array;
    let removed = 0;
    
    // Pre-calculate kept voxel indices
    const keptVoxelIndices = new Set<number>();
    if (useVoxelMask) {
        for (let i = 0; i < numPoints; i+=BATCH_SIZE) {
            const end = Math.min(i + BATCH_SIZE, numPoints);
            for (let j = i; j < end; j++) {
                if (keptClusters.has(pointLabels[j])) {
                    keptVoxelIndices.add(voxelGrid.pointToVoxelIdx[j]);
                }
            }
             if (progressCallback && i % (BATCH_SIZE * 2) === 0) {
                 // Slight update during this sub-step
                 progressCallback(0.82, `Refining mask... ${(i/numPoints*100).toFixed(0)}%`);
             }
            await new Promise(r => setTimeout(r, 0));
        }
    }

    if (progressCallback) progressCallback(0.9, 'Removing noise points...');

    // Final Deletion Loop (with detailed progress)
    for (let i = 0; i < numPoints; i += BATCH_SIZE) {
        const end = Math.min(i + BATCH_SIZE, numPoints);
        for (let j = i; j < end; j++) {
            let keep = false;
            const lbl = pointLabels[j];
            
            if (keptClusters.has(lbl)) keep = true;
            
            if (useVoxelMask) {
                 const vIdx = voxelGrid.pointToVoxelIdx[j];
                 if (keptVoxelIndices.has(vIdx)) keep = true; 
            }

            if (!keep) {
                state[j] = state[j] | State.deleted;
                removed++;
            }
        }
        
        if (progressCallback) {
            const localPct = (i / numPoints) * 100;
            const globalProgress = 0.9 + (i / numPoints) * 0.1; // 90% -> 100%
            progressCallback(
                globalProgress, 
                `Deleting: ${i.toLocaleString()} / ${numPoints.toLocaleString()} points (${localPct.toFixed(1)}%)`
            );
        }
        await new Promise(r => setTimeout(r, 0));
    }

    splat.updateState(State.deleted);
    splat.scene.forceRender = true;
    splat.scene.events.fire('splat.stateChanged', splat);
    
    if (progressCallback) {
        progressCallback(1.0, `Done! Removed ${removed.toLocaleString()} noise points.`);
    }
}