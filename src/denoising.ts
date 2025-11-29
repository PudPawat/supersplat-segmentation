import { GSplatData, Vec3 } from 'playcanvas';
import { ElementType } from './element';
import { Splat } from './splat';
import { State } from './splat-state';

/**
 * Denoising for Gaussian Splatting data using DBSCAN clustering
 * Ported from Python cluster_gaussian_splatting_voxel_fast.py
 */

interface VoxelGrid {
    centers: Float32Array; // flattened array of [x, y, z] for each voxel
    pointToVoxelIdx: Uint32Array; // maps point index to voxel index
    numVoxels: number;
}

/**
 * Create a voxel grid from point positions (optimized version)
 */
function createVoxelGridFast(positions: Float32Array, voxelSize: number): VoxelGrid {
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
 * Calculate Euclidean distance squared between two points
 */
function distanceSquared(a: Float32Array, aIdx: number, b: Float32Array, bIdx: number): number {
    const dx = a[aIdx * 3] - b[bIdx * 3];
    const dy = a[aIdx * 3 + 1] - b[bIdx * 3 + 1];
    const dz = a[aIdx * 3 + 2] - b[bIdx * 3 + 2];
    return dx * dx + dy * dy + dz * dz;
}

/**
 * DBSCAN clustering algorithm (single-threaded with frequent yield points for UI responsiveness)
 * Returns labels array where -1 indicates noise points
 */
async function dbscan(
    points: Float32Array,
    numPoints: number,
    eps: number,
    minSamples: number,
    progressCallback?: (progress: number, message: string) => void
): Promise<Int32Array> {
    const labels = new Int32Array(numPoints).fill(-1); // -1 means unvisited/noise
    let clusterId = 0;
    const epsSquared = eps * eps;
    
    // Build spatial index using simple grid for faster neighbor search
    // For simplicity, we'll use a brute force approach but optimized
    const visited = new Uint8Array(numPoints);
    
    // Yield more frequently to keep UI responsive
    const YIELD_INTERVAL = 10; // Yield every 10 points
    const MAX_ITERATIONS_PER_YIELD = 50; // Max iterations in inner loops before yielding
    let processedCount = 0;
    let iterationCount = 0;
    
    for (let i = 0; i < numPoints; i++) {
        if (visited[i]) continue;
        
        visited[i] = 1;
        
        // Find neighbors within eps distance
        const neighbors: number[] = [];
        for (let j = 0; j < numPoints; j++) {
            if (distanceSquared(points, i, points, j) <= epsSquared) {
                neighbors.push(j);
            }
            
            // Yield during neighbor search if taking too long
            iterationCount++;
            if (iterationCount >= MAX_ITERATIONS_PER_YIELD) {
                iterationCount = 0;
                await new Promise(resolve => setTimeout(resolve, 0));
            }
        }
        
        if (neighbors.length < minSamples) {
            // Point is noise
            labels[i] = -1;
        } else {
            // Start new cluster
            labels[i] = clusterId;
            
            // Expand cluster
            let seedSet = [...neighbors];
            let seedIdx = 0;
            
            while (seedIdx < seedSet.length) {
                const q = seedSet[seedIdx];
                
                if (!visited[q]) {
                    visited[q] = 1;
                    
                    // Find neighbors of q
                    const qNeighbors: number[] = [];
                    for (let j = 0; j < numPoints; j++) {
                        if (distanceSquared(points, q, points, j) <= epsSquared) {
                            qNeighbors.push(j);
                        }
                        
                        // Yield during neighbor search
                        iterationCount++;
                        if (iterationCount >= MAX_ITERATIONS_PER_YIELD) {
                            iterationCount = 0;
                            await new Promise(resolve => setTimeout(resolve, 0));
                        }
                    }
                    
                    if (qNeighbors.length >= minSamples) {
                        // Add new neighbors to seed set
                        for (const neighbor of qNeighbors) {
                            if (!seedSet.includes(neighbor)) {
                                seedSet.push(neighbor);
                            }
                        }
                    }
                }
                
                if (labels[q] === -1) {
                    labels[q] = clusterId;
                }
                
                seedIdx++;
            }
            
            clusterId++;
        }
        
        processedCount++;
        
        // Yield to UI every YIELD_INTERVAL points
        if (processedCount % YIELD_INTERVAL === 0) {
            const progress = 0.4 + (i / numPoints) * 0.2; // 40-60% of total progress
            if (progressCallback) {
                progressCallback(progress, `Processing DBSCAN: ${i.toLocaleString()}/${numPoints.toLocaleString()} points`);
            }
            // Yield to event loop using requestAnimationFrame for better responsiveness
            await new Promise(resolve => {
                requestAnimationFrame(() => {
                    setTimeout(resolve, 0);
                });
            });
        }
    }
    
    return labels;
}

/**
 * Apply denoising to a splat using DBSCAN clustering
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
        progressCallback(0.2, 'Creating voxel grid...');
    }
    
    // Create voxel grid for downsampling
    const voxelGrid = createVoxelGridFast(positions, voxelSize);
    
    if (progressCallback) {
        progressCallback(0.4, `Running DBSCAN on ${voxelGrid.numVoxels.toLocaleString()} voxels (single-threaded)...`);
    }
    
    // Run DBSCAN on voxel centers (single-threaded)
    const voxelLabels = await dbscan(
        voxelGrid.centers,
        voxelGrid.numVoxels,
        eps,
        minSamples,
        (progress, message) => {
            if (progressCallback) {
                progressCallback(progress, message);
            }
        }
    );
    
    if (progressCallback) {
        progressCallback(0.6, 'Mapping cluster labels to points...');
    }
    
    // Map cluster labels from voxels to original points (with yield points)
    const pointLabels = new Int32Array(numPoints);
    const MAPPING_YIELD_INTERVAL = 10000;
    for (let i = 0; i < numPoints; i++) {
        const voxelIdx = voxelGrid.pointToVoxelIdx[i];
        pointLabels[i] = voxelLabels[voxelIdx];
        
        if (i % MAPPING_YIELD_INTERVAL === 0) {
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
    }
    
    if (progressCallback) {
        progressCallback(0.7, 'Filtering clusters by size...');
    }
    
    // Count points per cluster (with yield points)
    const clusterCounts = new Map<number, number>();
    const COUNTING_YIELD_INTERVAL = 10000;
    for (let i = 0; i < numPoints; i++) {
        const label = pointLabels[i];
        clusterCounts.set(label, (clusterCounts.get(label) || 0) + 1);
        
        if (i % COUNTING_YIELD_INTERVAL === 0) {
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
    }
    
    // Filter clusters by size
    const labelsToKeep = new Set<number>();
    for (const [label, count] of clusterCounts.entries()) {
        if (label !== -1 && count >= filterSize) {
            labelsToKeep.add(label);
        }
    }
    
    if (labelsToKeep.size === 0) {
        throw new Error(`No clusters meet size threshold ${filterSize}. Largest cluster: ${Math.max(...clusterCounts.values())}. Try lowering filter size.`);
    }
    
    if (progressCallback) {
        progressCallback(0.8, 'Marking noise points for removal...');
    }
    
    // Create mask for points to keep (with yield points)
    const keepMask = new Uint8Array(numPoints);
    const MASK_YIELD_INTERVAL = 10000;
    for (let i = 0; i < numPoints; i++) {
        if (labelsToKeep.has(pointLabels[i])) {
            keepMask[i] = 1;
        }
        
        if (i % MASK_YIELD_INTERVAL === 0) {
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
    }
    
    // Apply voxel mask if enabled (with yield points)
    // This implements the same logic as Python: keep_mask = keep_mask & voxel_mask
    // where voxel_mask is true for all points in voxels that contain at least one kept point
    if (useVoxelMask) {
        if (progressCallback) {
            progressCallback(0.85, 'Applying voxel mask...');
        }
        
        // Step 1: Collect voxel indices of kept points
        const keptVoxelIndices = new Set<number>();
        for (let i = 0; i < numPoints; i++) {
            if (keepMask[i]) {
                keptVoxelIndices.add(voxelGrid.pointToVoxelIdx[i]);
            }
            
            if (i % MASK_YIELD_INTERVAL === 0) {
                await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
            }
        }
        
        // Step 2: Create voxel mask - points are kept only if their voxel contains at least one kept point
        // Then AND it with the existing keepMask (same as Python: keep_mask = keep_mask & voxel_mask)
        for (let i = 0; i < numPoints; i++) {
            // Only keep points that are both in keepMask AND in an occupied voxel
            if (keepMask[i] && !keptVoxelIndices.has(voxelGrid.pointToVoxelIdx[i])) {
                keepMask[i] = 0;
            }
            
            if (i % MASK_YIELD_INTERVAL === 0) {
                await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
            }
        }
    }
    
    if (progressCallback) {
        progressCallback(0.9, 'Removing noise points...');
    }
    
    // Mark noise points as deleted using the same mechanism as backspace delete (with yield points)
    const state = splatData.getProp('state') as Uint8Array;
    let numRemoved = 0;
    let numKept = 0;
    const REMOVAL_YIELD_INTERVAL = 10000;
    for (let i = 0; i < numPoints; i++) {
        if (!keepMask[i]) {
            // Mark as deleted (same as DeleteSelectionOp)
            state[i] = state[i] | State.deleted;
            numRemoved++;
        } else {
            numKept++;
        }
        
        if (i % REMOVAL_YIELD_INTERVAL === 0) {
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
    }
    
    // Update state texture and trigger render
    splat.updateState(State.deleted);
    
    // Log results for debugging
    console.log(`[Denoising] Original points: ${numPoints.toLocaleString()}`);
    console.log(`[Denoising] Kept points: ${numKept.toLocaleString()} (${(100 * numKept / numPoints).toFixed(1)}%)`);
    console.log(`[Denoising] Removed points: ${numRemoved.toLocaleString()} (${(100 * numRemoved / numPoints).toFixed(1)}%)`);
    
    if (progressCallback) {
        progressCallback(1.0, `Complete! Removed ${numRemoved.toLocaleString()} noise points (${numKept.toLocaleString()} remaining)`);
    }
    
    // Trigger update
    splat.scene.forceRender = true;
    splat.scene.events.fire('splat.stateChanged', splat);
}

