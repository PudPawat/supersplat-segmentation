import { Events } from './events';
import { Splat } from './splat';
import { BufferWriter } from './serialize/writer';

const writePlyHeader = (vertexCount: number, writer: BufferWriter) => {
    const header = 
`ply
format binary_little_endian 1.0
element vertex ${vertexCount}
property float x
property float y
property float z
property float f_dc_0
property float f_dc_1
property float f_dc_2
property float opacity
property float scale_0
property float scale_1
property float scale_2
property float rot_0
property float rot_1
property float rot_2
property float rot_3
end_header
`;
    const encoder = new TextEncoder();
    const data = encoder.encode(header);
    writer.write(data);
};

const registerOptimizationEvents = (events: Events) => {
    
    events.on('optimization.start', async (mode: string, splat: Splat) => {
        
        if (!splat) {
            events.fire('optimization.end');
            return;
        }

        // --- TUNED SETTINGS ---
        let OPACITY_THRESHOLD = 0.0001; 
        let DENSITY_THRESHOLD = 1;    
        let GRID_DIVISIONS = 128.0;

        if (mode === 'heavy') {
            // HEAVY: Aggressive cleaning
            // Removes faint objects < 5% opacity
            OPACITY_THRESHOLD = 0.05; 
            // Needs 4 neighbors to survive (removes floating sparkles)
            DENSITY_THRESHOLD = 4;   
            GRID_DIVISIONS = 64.0;    
        } else {
            // LIGHT: Extremely Safe 
            // Only removes points that are 99.99% transparent (0.01%)
            OPACITY_THRESHOLD = 0.0001; 
            // Keeps everything else, even isolated points
            DENSITY_THRESHOLD = 1;    
            GRID_DIVISIONS = 128.0;   
        }

        events.fire('optimization.progress', `Initializing ${mode.toUpperCase()} clean...`, 0);
        console.log(`Optimization Mode: ${mode}`, { OPACITY_THRESHOLD, DENSITY_THRESHOLD });
        
        await new Promise(resolve => setTimeout(resolve, 50));

        try {
            console.time('Optimization');
            
            const splatData = (splat as any).splatData;
            const x = splatData.getProp('x');
            const y = splatData.getProp('y');
            const z = splatData.getProp('z');
            const f_dc_0 = splatData.getProp('f_dc_0');
            const f_dc_1 = splatData.getProp('f_dc_1');
            const f_dc_2 = splatData.getProp('f_dc_2');
            const opacity = splatData.getProp('opacity');
            const scale_0 = splatData.getProp('scale_0');
            const scale_1 = splatData.getProp('scale_1');
            const scale_2 = splatData.getProp('scale_2');
            const rot_0 = splatData.getProp('rot_0');
            const rot_1 = splatData.getProp('rot_1');
            const rot_2 = splatData.getProp('rot_2');
            const rot_3 = splatData.getProp('rot_3');

            const count = splat.numSplats;

            // --- 2. Calculate Bounds ---
            events.fire('optimization.progress', 'Analyzing Volume...', 0.05);
            await new Promise(r => setTimeout(r, 10));

            let minX = Infinity, minY = Infinity, minZ = Infinity;
            let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

            for (let i = 0; i < count; i += 10) {
                const vx = x[i];
                if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
                const vy = y[i];
                if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
                const vz = z[i];
                if (vz < minZ) minZ = vz; if (vz > maxZ) maxZ = vz;
            }

            const width = maxX - minX;
            const gridSize = width / GRID_DIVISIONS; 
            const invGridSize = 1.0 / gridSize;

            // --- 3. First Pass: Visibility Culling ---
            events.fire('optimization.progress', 'Removing Invisible Splats...', 0.1);
            await new Promise(r => setTimeout(r, 10));

            const keepMask = new Uint8Array(count); 
            let keptCount = 0;

            for (let i = 0; i < count; i++) {
                // Stricter check: < 0.0001 is gone
                if (opacity[i] < OPACITY_THRESHOLD) {
                    keepMask[i] = 0;
                    continue;
                }
                keepMask[i] = 1;
                keptCount++;
            }

            // --- 4. Second Pass: Density Map ---
            const resultIndices = new Uint32Array(count); 
            let finalCount = 0;

            if (DENSITY_THRESHOLD > 1) {
                events.fire('optimization.progress', 'Building Density Map...', 0.3);
                await new Promise(r => setTimeout(r, 10));

                const capacity = keptCount * 2; 
                const tableIndex = new Int32Array(capacity).fill(-1); 
                const tableCount = new Int32Array(capacity).fill(0); 
                const tableX = new Int32Array(capacity);
                const tableY = new Int32Array(capacity);
                const tableZ = new Int32Array(capacity);

                // Build Map
                for (let i = 0; i < count; i++) {
                    if (keepMask[i] === 0) continue;

                    const gx = Math.floor((x[i] - minX) * invGridSize) | 0;
                    const gy = Math.floor((y[i] - minY) * invGridSize) | 0;
                    const gz = Math.floor((z[i] - minZ) * invGridSize) | 0;

                    let hash = ((gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791)) >>> 0;
                    hash = hash % capacity;

                    while (true) {
                        const existingIdx = tableIndex[hash];
                        if (existingIdx === -1) {
                            tableIndex[hash] = 1; 
                            tableX[hash] = gx; tableY[hash] = gy; tableZ[hash] = gz;
                            tableCount[hash] = 1;
                            break;
                        } else if (tableX[hash] === gx && tableY[hash] === gy && tableZ[hash] === gz) {
                            tableCount[hash]++;
                            break;
                        }
                        hash = (hash + 1) % capacity;
                    }
                }

                // Filter by Density
                events.fire('optimization.progress', 'Removing Noise...', 0.5);
                await new Promise(r => setTimeout(r, 10));

                for (let i = 0; i < count; i++) {
                    if (keepMask[i] === 0) continue;

                    const gx = Math.floor((x[i] - minX) * invGridSize) | 0;
                    const gy = Math.floor((y[i] - minY) * invGridSize) | 0;
                    const gz = Math.floor((z[i] - minZ) * invGridSize) | 0;

                    let hash = ((gx * 73856093) ^ (gy * 19349663) ^ (gz * 83492791)) >>> 0;
                    hash = hash % capacity;

                    while (true) {
                        if (tableX[hash] === gx && tableY[hash] === gy && tableZ[hash] === gz) {
                            if (tableCount[hash] >= DENSITY_THRESHOLD) {
                                resultIndices[finalCount++] = i;
                            }
                            break;
                        }
                        hash = (hash + 1) % capacity;
                    }
                }
            } else {
                events.fire('optimization.progress', 'Finalizing...', 0.5);
                for (let i = 0; i < count; i++) {
                    if (keepMask[i] === 1) {
                        resultIndices[finalCount++] = i;
                    }
                }
            }

            console.log(`Optimization: Cleaned ${count} -> ${finalCount} splats`);

            // --- 5. Write Result ---
            const bufferWriter = new BufferWriter();
            writePlyHeader(finalCount, bufferWriter);

            const floatsPerVertex = 14;
            const bytesPerVertex = floatsPerVertex * 4;
            const writeChunkSize = 10000; 
            const buffer = new ArrayBuffer(writeChunkSize * bytesPerVertex);
            const view = new DataView(buffer);
            const uint8View = new Uint8Array(buffer);

            let verticesWritten = 0;

            while (verticesWritten < finalCount) {
                if (verticesWritten % 50000 === 0) {
                     const progress = 0.60 + (0.35 * (verticesWritten / finalCount));
                     events.fire('optimization.progress', 'Writing File...', progress);
                     await new Promise(r => setTimeout(r, 0));
                }

                const batchCount = Math.min(writeChunkSize, finalCount - verticesWritten);
                const batchBytes = batchCount * bytesPerVertex;

                for (let k = 0; k < batchCount; k++) {
                    const idx = resultIndices[verticesWritten + k];
                    let offset = k * bytesPerVertex;

                    view.setFloat32(offset, x[idx], true); offset += 4;
                    view.setFloat32(offset, y[idx], true); offset += 4;
                    view.setFloat32(offset, z[idx], true); offset += 4;
                    view.setFloat32(offset, f_dc_0[idx], true); offset += 4;
                    view.setFloat32(offset, f_dc_1[idx], true); offset += 4;
                    view.setFloat32(offset, f_dc_2[idx], true); offset += 4;
                    view.setFloat32(offset, opacity[idx], true); offset += 4;
                    view.setFloat32(offset, scale_0[idx], true); offset += 4;
                    view.setFloat32(offset, scale_1[idx], true); offset += 4;
                    view.setFloat32(offset, scale_2[idx], true); offset += 4;
                    view.setFloat32(offset, rot_0[idx], true); offset += 4;
                    view.setFloat32(offset, rot_1[idx], true); offset += 4;
                    view.setFloat32(offset, rot_2[idx], true); offset += 4;
                    view.setFloat32(offset, rot_3[idx], true); offset += 4;
                }

                if (batchCount < writeChunkSize) {
                    bufferWriter.write(uint8View.subarray(0, batchBytes));
                } else {
                    bufferWriter.write(uint8View);
                }
                verticesWritten += batchCount;
            }

            // --- 6. Import ---
            events.fire('optimization.progress', 'Importing...', 0.99);
            await new Promise(r => setTimeout(r, 10));

            const buffers = bufferWriter.close();
            const blob = new Blob(buffers as unknown as ArrayBuffer[], { type: 'application/octet-stream' });
            
            const originalName = splat.filename || 'optimized';
            const newName = `${mode}_${finalCount}_${originalName}`;
            const file = new File([blob], newName, { type: 'application/octet-stream' });

            await events.invoke('import', [{
                filename: newName,
                contents: file
            }]);

            console.timeEnd('Optimization');

        } catch (err) {
            console.error('Optimization failed', err);
            events.fire('optimization.progress', 'Failed', 1);
        } finally {
            events.fire('optimization.end');
        }
    });
};

export { registerOptimizationEvents };