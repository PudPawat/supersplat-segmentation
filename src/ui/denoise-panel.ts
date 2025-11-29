import { Button, Container, Label, NumericInput, Panel } from '@playcanvas/pcui';

import { Events } from '../events';
import { Splat } from '../splat';
import { State } from '../splat-state';
import { BufferWriter } from '../serialize/writer';
import { serializePly } from '../splat-serialize';

class DenoisePanel extends Panel {
    constructor(events: Events, args = {}) {
        args = {
            ...args,
            headerText: 'DENOISING',
            id: 'denoise-panel',
            resizable: 'top',
            resizeMax: 1000,
            collapsed: true,
            collapsible: true,
            collapseHorizontally: false,
            flex: true,
            flexDirection: 'column'
        };

        super(args);

        const controlsContainer = new Container({
            id: 'denoise-controls-container',
            class: 'denoise-controls'
        });

        // EPS parameter
        const epsContainer = new Container({
            class: 'control-parent'
        });

        const epsLabel = new Label({
            class: 'control-label',
            text: 'EPS (neighborhood radius)'
        });

        const epsInput = new NumericInput({
            class: 'control-element-expand',
            value: 0.02,
            min: 0.001,
            max: 1.0,
            precision: 6,
            step: 0.001
        });

        epsContainer.append(epsLabel);
        epsContainer.append(epsInput);

        // Min samples
        const minSamplesContainer = new Container({
            class: 'control-parent'
        });

        const minSamplesLabel = new Label({
            class: 'control-label',
            text: 'Min Samples'
        });

        const minSamplesInput = new NumericInput({
            class: 'control-element-expand',
            value: 3,
            min: 1,
            max: 1000,
            precision: 0,
            step: 1
        });

        minSamplesContainer.append(minSamplesLabel);
        minSamplesContainer.append(minSamplesInput);

        // Filter size
        const filterSizeContainer = new Container({
            class: 'control-parent'
        });

        const filterSizeLabel = new Label({
            class: 'control-label',
            text: 'Min Cluster Size'
        });

        const filterSizeInput = new NumericInput({
            class: 'control-element-expand',
            value: 1000,
            min: 1,
            max: 10000000,
            precision: 0,
            step: 1000
        });

        filterSizeContainer.append(filterSizeLabel);
        filterSizeContainer.append(filterSizeInput);

        // Voxel size
        const voxelSizeContainer = new Container({
            class: 'control-parent'
        });

        const voxelSizeLabel = new Label({
            class: 'control-label',
            text: 'Voxel Size (0 = auto)'
        });

        const voxelSizeInput = new NumericInput({
            class: 'control-element-expand',
            value: 0.01,
            min: 0,
            max: 1000,
            precision: 6,
            step: 0.001
        });

        voxelSizeContainer.append(voxelSizeLabel);
        voxelSizeContainer.append(voxelSizeInput);

        // Use voxel mask checkbox (using a button as toggle)
        const voxelMaskContainer = new Container({
            class: 'control-parent'
        });

        const voxelMaskLabel = new Label({
            class: 'control-label',
            text: 'Use Voxel Mask'
        });

        const voxelMaskButton = new Button({
            class: 'control-element',
            text: 'Enabled',
            width: 100
        });

        let useVoxelMask = true;
        voxelMaskButton.on('click', () => {
            useVoxelMask = !useVoxelMask;
            voxelMaskButton.text = useVoxelMask ? 'Enabled' : 'Disabled';
            voxelMaskButton.class[useVoxelMask ? 'remove' : 'add']('pcui-button-danger');
        });

        voxelMaskContainer.append(voxelMaskLabel);
        voxelMaskContainer.append(voxelMaskButton);

        // Status label
        const statusLabel = new Label({
            class: 'denoise-status',
            text: 'Ready',
            hidden: true
        });

        // Processing mode toggle
        const modeContainer = new Container({
            class: 'control-parent'
        });

        const modeLabel = new Label({
            class: 'control-label',
            text: 'Processing Mode'
        });

        const modeButton = new Button({
            class: 'control-element',
            text: 'Python (Fast) ⚡',
            width: 180
        });

        const modeWarning = new Label({
            class: 'denoise-mode-warning',
            text: '⚠️ TypeScript mode is VERY SLOW (minutes). Python takes ~15 seconds. Start server: python3 denoise_server.py (or node denoise_server.js)',
            hidden: true
        });

        let usePython = true;
        modeButton.on('click', () => {
            usePython = !usePython;
            modeButton.text = usePython ? 'Python (Fast) ⚡' : 'TypeScript (Slow) 🐌';
            modeButton.class[usePython ? 'remove' : 'add']('pcui-button-danger');
            modeWarning.hidden = usePython;
        });

        modeContainer.append(modeLabel);
        modeContainer.append(modeButton);
        modeContainer.append(modeWarning);

        // Apply button
        const applyButton = new Button({
            class: 'denoise-apply-button',
            text: 'Apply Denoising'
        });

        // Load result button (for Python mode)
        const loadResultButton = new Button({
            class: 'denoise-load-result-button',
            text: 'Load Python Result',
            hidden: true,
            enabled: false
        });

        // Progress container (hidden by default)
        const progressContainer = new Container({
            class: 'denoise-progress-container',
            hidden: true
        });

        const progressLabel = new Label({
            class: 'denoise-progress-label',
            text: ''
        });

        progressContainer.append(progressLabel);

        controlsContainer.append(epsContainer);
        controlsContainer.append(minSamplesContainer);
        controlsContainer.append(filterSizeContainer);
        controlsContainer.append(voxelSizeContainer);
        controlsContainer.append(voxelMaskContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(modeContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(statusLabel);
        controlsContainer.append(applyButton);
        controlsContainer.append(loadResultButton);
        controlsContainer.append(progressContainer);

        this.content.append(controlsContainer);

        let currentSplat: Splat | null = null;
        let isProcessing = false;

        // Update current splat when selection changes
        events.on('selection.changed', (selection: any) => {
            if (selection instanceof Splat) {
                currentSplat = selection;
                statusLabel.hidden = false;
                statusLabel.text = `Ready - ${selection.numSplats.toLocaleString()} splats`;
            } else {
                currentSplat = null;
                statusLabel.hidden = false;
                statusLabel.text = 'No splat selected';
            }
        });

        // Apply denoising
        applyButton.on('click', async () => {
            if (!currentSplat || isProcessing) {
                return;
            }

            isProcessing = true;
            applyButton.enabled = false;
            applyButton.text = 'Processing...';
            progressContainer.hidden = false;
            statusLabel.hidden = true;

            try {
                const eps = epsInput.value;
                const minSamples = Math.floor(minSamplesInput.value);
                const filterSize = Math.floor(filterSizeInput.value);
                // Use voxelSize if > 0, otherwise null (auto)
                const voxelSize = voxelSizeInput.value > 0 ? voxelSizeInput.value : null;
                
                console.log('[Denoising] Parameters:', {
                    eps,
                    minSamples,
                    filterSize,
                    voxelSize: voxelSize || 'auto',
                    useVoxelMask
                });

                if (usePython) {
                    // Use Python for denoising (faster)
                    await applyDenoisingPython(
                        currentSplat,
                        eps,
                        minSamples,
                        filterSize,
                        voxelSize,
                        useVoxelMask,
                        events,
                        (progress, message) => {
                            progressLabel.text = `${Math.round(progress * 100)}% - ${message}`;
                        },
                        loadResultButton
                    );
                } else {
                    // Use TypeScript for denoising (slower but works in browser)
                    const { applyDenoising } = await import('../denoising');
                    await applyDenoising(
                        currentSplat,
                        eps,
                        minSamples,
                        filterSize,
                        voxelSize,
                        useVoxelMask,
                        (progress, message) => {
                            progressLabel.text = `${Math.round(progress * 100)}% - ${message}`;
                            if (currentSplat) {
                                currentSplat.scene.forceRender = true;
                            }
                        }
                    );
                }

                statusLabel.hidden = false;
                if (currentSplat) {
                    // After updateState, numSplats excludes deleted points, numDeleted is set
                    const currentCount = currentSplat.numSplats;
                    const deletedCount = (currentSplat as any).numDeleted || 0;
                    const originalCount = currentCount + deletedCount;
                    if (deletedCount > 0) {
                        statusLabel.text = `Complete! Removed ${deletedCount.toLocaleString()} points (${currentCount.toLocaleString()} remaining, ${(100 * currentCount / originalCount).toFixed(1)}%). Export to save the denoised file.`;
                    } else {
                        statusLabel.text = 'Complete! No points were removed. Try adjusting parameters (lower filter size, adjust eps).';
                    }
                } else {
                    statusLabel.text = 'Complete! Noise points removed. Export to save the denoised file.';
                }
                progressContainer.hidden = true;
            } catch (error) {
                console.error('Denoising error:', error);
                statusLabel.hidden = false;
                statusLabel.text = `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
                progressContainer.hidden = true;
            } finally {
                isProcessing = false;
                applyButton.enabled = true;
                applyButton.text = 'Apply Denoising';
            }
        });

        // Load result button handler (for Python mode)
        loadResultButton.on('click', async () => {
            if (isProcessing) {
                return;
            }

            try {
                // Use file picker to load the processed file
                if (window.showOpenFilePicker) {
                    const [fileHandle] = await window.showOpenFilePicker({
                        types: [{
                            description: 'PLY files',
                            accept: { 'application/octet-stream': ['.ply'] }
                        }],
                        multiple: false
                    });

                    const file = await fileHandle.getFile();
                    
                    // Import the processed file
                    const importedSplats = await events.invoke('import', [{
                        filename: file.name,
                        contents: file
                    }]) as Splat[];

                    if (importedSplats && importedSplats.length > 0) {
                        const newSplat = importedSplats[0];
                        
                        // Keep the original splat and add the processed one as a new splat
                        if (currentSplat) {
                            let originalPointCount = 0;
                            let newPointCount = 0;
                            
                            try {
                                if (currentSplat.splatData) {
                                    originalPointCount = currentSplat.splatData.numSplats;
                                }
                                if (newSplat.splatData) {
                                    newPointCount = newSplat.splatData.numSplats;
                                }
                            } catch (error) {
                                console.warn('[Denoising] Error getting point counts:', error);
                            }
                            
                            // Rename the new splat to indicate it's the denoised version
                            const originalName = currentSplat.filename || currentSplat.name || 'splat';
                            const baseName = originalName.replace(/\.(ply|splat)$/i, '');
                            const extension = originalName.match(/\.(ply|splat)$/i)?.[1] || 'ply';
                            newSplat.name = `${baseName}_denoised.${extension}`;
                            if (newSplat.filename) {
                                newSplat.filename = `${baseName}_denoised.${extension}`;
                            }
                            
                            // Select the new splat (original remains in the scene)
                            events.fire('selection', newSplat);
                            statusLabel.hidden = false;
                            if (originalPointCount > 0) {
                                statusLabel.text = `Loaded: ${file.name} - Removed ${(originalPointCount - newPointCount).toLocaleString()} points (${newPointCount.toLocaleString()} remaining). Original splat kept.`;
                            } else {
                                statusLabel.text = `Loaded: ${file.name} (${newPointCount.toLocaleString()} points). Original splat kept.`;
                            }
                        } else {
                            statusLabel.hidden = false;
                            statusLabel.text = `Loaded: ${file.name}`;
                        }
                        loadResultButton.hidden = true;
                        loadResultButton.enabled = false;
                    } else {
                        throw new Error('Failed to load processed file');
                    }
                } else {
                    // Fallback: use file input
                    const input = document.createElement('input');
                    input.type = 'file';
                    input.accept = '.ply';
                    input.onchange = async (e) => {
                        const file = (e.target as HTMLInputElement).files?.[0];
                        if (file) {
                            const importedSplats = await events.invoke('import', [{
                                filename: file.name,
                                contents: file
                            }]) as Splat[];

                            if (importedSplats && importedSplats.length > 0) {
                                statusLabel.hidden = false;
                                statusLabel.text = `Loaded: ${file.name}`;
                                loadResultButton.hidden = true;
                                loadResultButton.enabled = false;
                            }
                        }
                    };
                    input.click();
                }
            } catch (error) {
                if (error instanceof Error && error.name !== 'AbortError') {
                    statusLabel.hidden = false;
                    statusLabel.text = `Error: ${error.message}`;
                }
            }
        });

        // Toggle panel visibility
        events.on('denoisePanel.toggle', () => {
            this.collapsed = !this.collapsed;
            events.fire('denoisePanel.visible', !this.collapsed);
        });

        events.function('denoisePanel.visible', () => {
            return !this.collapsed;
        });

        // Fire initial visibility state
        events.fire('denoisePanel.visible', !this.collapsed);
    }
}

/**
 * Try to execute Python script automatically via local server
 * Supports both Node.js server (denoise_server.js) and Python server (denoise_server.py)
 */
async function tryExecutePythonViaServer(
    inputFile: File,
    outputFilename: string,
    eps: number,
    minSamples: number,
    filterSize: number,
    voxelSize: number | null,
    useVoxelMask: boolean
): Promise<File | null> {
    // Try to call a local HTTP server endpoint (if available)
    // Supports both Node.js server (denoise_server.js) and Python server (denoise_server.py)
    // Run either: node denoise_server.js  OR  python3 denoise_server.py
    try {
        const formData = new FormData();
        formData.append('file', inputFile);
        formData.append('eps', eps.toString());
        formData.append('min_samples', minSamples.toString());
        formData.append('filter_size', filterSize.toString());
        if (voxelSize !== null && voxelSize > 0) {
            formData.append('voxel_size', voxelSize.toString());
        }
        formData.append('use_voxel_mask', useVoxelMask.toString());
        
        console.log('[Denoising] Sending to server:', {
            eps,
            minSamples,
            filterSize,
            voxelSize: voxelSize || 'auto',
            useVoxelMask
        });

        const response = await fetch('http://localhost:8080/denoise', {
            method: 'POST',
            body: formData
        });

        if (response.ok) {
            const blob = await response.blob();
            
            // Check if the response is actually an error JSON
            if (blob.size < 1000) {
                const text = await blob.text();
                try {
                    const errorData = JSON.parse(text);
                    if (errorData.error) {
                        console.error('[Denoising] Server error:', errorData.error);
                        throw new Error(`Python processing failed: ${errorData.error}`);
                    }
                } catch (e) {
                    // Not JSON, continue with blob
                }
            }
            
            // Verify the file size makes sense
            if (blob.size === 0) {
                throw new Error('Python script returned empty file. Check server logs for errors.');
            }
            
            return new File([blob], outputFilename, { type: 'application/octet-stream' });
        } else {
            // Try to get error message from response
            const errorText = await response.text();
            let errorMessage = `Server returned ${response.status}: ${response.statusText}`;
            try {
                const errorData = JSON.parse(errorText);
                if (errorData.error) {
                    errorMessage = errorData.error;
                }
            } catch (e) {
                if (errorText) {
                    errorMessage = errorText;
                }
            }
            throw new Error(errorMessage);
        }
    } catch (error) {
        // Local server not available, fall back to manual process
        console.log('Local server not available:', error);
        console.log('To use automatic Python processing, start the server:');
        console.log('  Option 1: python3 denoise_server.py');
        console.log('  Option 2: node denoise_server.js');
        console.log('Then the UI will automatically use Python for denoising.');
    }
    return null;
}

/**
 * Apply denoising using Python script (faster)
 */
async function applyDenoisingPython(
    splat: Splat,
    eps: number,
    minSamples: number,
    filterSize: number,
    voxelSize: number | null,
    useVoxelMask: boolean,
    events: Events,
    progressCallback?: (progress: number, message: string) => void,
    loadResultButton?: Button
): Promise<void> {
    if (progressCallback) {
        progressCallback(0.1, 'Exporting PLY file (including all points)...');
    }

    // Export current splat to PLY
    // IMPORTANT: For denoising, we need ALL points (including deleted ones)
    // So we temporarily clear deleted flags, export, then restore them
    const splatData = splat.splatData;
    const state = splatData.getProp('state') as Uint8Array;
    const deletedBackup = new Uint8Array(state.length);
    let hadDeletedPoints = false;
    
    // Get the ORIGINAL total point count BEFORE we do anything
    // This is the true count of all points in the splat (including deleted ones)
    const originalTotalPointCount = splatData.numSplats;
    
    // Backup and temporarily clear deleted flags
    for (let i = 0; i < state.length; i++) {
        deletedBackup[i] = state[i];
        if ((state[i] & State.deleted) !== 0) {
            state[i] = state[i] & (~State.deleted);
            hadDeletedPoints = true;
        }
    }
    
    // Update state texture if we cleared any deleted flags
    if (hadDeletedPoints) {
        splat.updateState(State.deleted);
    }

    const originalFilename = splat.filename || splat.name || 'splat';
    const baseName = originalFilename.replace(/\.(ply|splat)$/i, '');
    const extension = originalFilename.match(/\.(ply|splat)$/i)?.[1] || 'ply';
    const tempInputFilename = `${baseName}_denoise_input.${extension}`;
    const tempOutputFilename = `${baseName}_denoise_output.${extension}`;

    // Create a buffer writer to collect the PLY data
    const bufferWriter = new BufferWriter();
    
    await serializePly(
        [splat],
        {
            maxSHBands: 3,
            selected: false,
            minOpacity: 0,
            removeInvalid: false,
            keepStateData: false,
            keepWorldTransform: false,
            keepColorTint: true
        },
        bufferWriter
    );
    
    // Restore deleted flags
    if (hadDeletedPoints) {
        for (let i = 0; i < state.length; i++) {
            state[i] = deletedBackup[i];
        }
        splat.updateState(State.deleted);
    }

    const buffers = bufferWriter.close();
    const blob = new Blob(buffers as unknown as ArrayBuffer[], { type: 'application/octet-stream' });
    const inputFile = new File([blob], tempInputFilename, { type: 'application/octet-stream' });

    // The originalExportedPointCount is the total points we exported (after clearing deleted flags)
    // This should match the number of points Python will process
    const originalExportedPointCount = splatData.numSplats; // This is now the count after clearing deleted flags
    console.log(`[Denoising] Exported ${originalExportedPointCount.toLocaleString()} points to Python (total in splat: ${originalTotalPointCount.toLocaleString()})`);

    if (progressCallback) {
        progressCallback(0.2, 'Trying to execute Python automatically...');
    }

    // Try to execute Python via local server first
    const processedFile = await tryExecutePythonViaServer(
        inputFile,
        tempOutputFilename,
        eps,
        minSamples,
        filterSize,
        voxelSize,
        useVoxelMask
    );

    if (processedFile) {
        // Success! Python executed automatically
        if (progressCallback) {
            progressCallback(0.9, 'Loading processed file...');
        }

        // Log file sizes for debugging
        const inputSize = inputFile.size;
        const outputSize = processedFile.size;
        console.log(`[Denoising] Input file size: ${inputSize.toLocaleString()} bytes`);
        console.log(`[Denoising] Output file size: ${outputSize.toLocaleString()} bytes`);
        console.log(`[Denoising] Size reduction: ${((1 - outputSize / inputSize) * 100).toFixed(1)}%`);

        if (outputSize >= inputSize) {
            console.warn(`[Denoising] WARNING: Output file is not smaller than input! Denoising may not have worked.`);
        }

        // Import the processed file automatically
        console.log(`[Denoising] Loading processed file: ${processedFile.name} (${processedFile.size.toLocaleString()} bytes)`);
        
        const importedSplats = await events.invoke('import', [{
            filename: processedFile.name,
            contents: processedFile
        }]) as Splat[];

        if (!importedSplats || importedSplats.length === 0) {
            throw new Error('Failed to import processed file - no splats returned');
        }

        const newSplat = importedSplats[0];
        console.log(`[Denoising] File imported successfully, waiting for splat to fully load...`);
        
        // Wait for the splat to fully load and initialize
        let newPointCount = 0;
        let attempts = 0;
        const maxAttempts = 50; // Wait up to 5 seconds
        
        while (attempts < maxAttempts) {
            try {
                if (newSplat && newSplat.splatData) {
                    newPointCount = newSplat.splatData.numSplats;
                    if (newPointCount > 0) {
                        break; // Successfully got the count
                    }
                }
            } catch (error) {
                // Splat not ready yet
            }
            await new Promise(resolve => setTimeout(resolve, 100));
            attempts++;
        }
        
        if (newPointCount === 0 && newSplat && newSplat.splatData) {
            // Try one more time
            try {
                newPointCount = newSplat.splatData.numSplats;
            } catch (error) {
                console.warn('[Denoising] Could not get point count, using file size estimate');
            }
        }
        
        console.log(`[Denoising] Original exported points: ${originalExportedPointCount.toLocaleString()}`);
        console.log(`[Denoising] Processed splat points: ${newPointCount.toLocaleString()}`);
        
        const removedCount = originalExportedPointCount - newPointCount;
        if (removedCount > 0) {
            console.log(`[Denoising] ✓ Points removed: ${removedCount.toLocaleString()} (${((removedCount / originalExportedPointCount) * 100).toFixed(1)}%)`);
        } else if (newPointCount > 0) {
            console.warn(`[Denoising] WARNING: No points were removed! Python may not have filtered correctly.`);
            console.warn(`[Denoising] File size reduced by ${((1 - outputSize / inputSize) * 100).toFixed(1)}% but point count is the same.`);
        } else {
            // Use file size as fallback indicator
            const estimatedRemoved = Math.max(0, originalExportedPointCount - Math.floor(originalExportedPointCount * (outputSize / inputSize)));
            console.log(`[Denoising] Estimated points removed from file size: ${estimatedRemoved.toLocaleString()}`);
        }

        // Keep the original splat and add the processed one as a new splat
        // Rename the new splat to indicate it's the denoised version
        const originalName = splat.filename || splat.name || 'splat';
        const baseName = originalName.replace(/\.(ply|splat)$/i, '');
        const extension = originalName.match(/\.(ply|splat)$/i)?.[1] || 'ply';
        newSplat.name = `${baseName}_denoised.${extension}`;
        if (newSplat.filename) {
            newSplat.filename = `${baseName}_denoised.${extension}`;
        }
        
        // Select the new splat (original remains in the scene)
        events.fire('selection', newSplat);

        if (progressCallback) {
            const removedCount = originalExportedPointCount - newPointCount;
            if (removedCount > 0) {
                progressCallback(1.0, `Complete! Removed ${removedCount.toLocaleString()} points (${newPointCount.toLocaleString()} remaining, ${((removedCount / originalExportedPointCount) * 100).toFixed(1)}% reduction)`);
            } else {
                progressCallback(1.0, `Complete! Processed file loaded (${newPointCount.toLocaleString()} points) - No points removed, check Python output`);
            }
        }
        return;
    }

    // Fallback to manual workflow
    if (progressCallback) {
        progressCallback(0.3, 'Preparing file for manual Python processing...');
    }

    try {
        // Always download the file (more reliable than showSaveFilePicker)
        // The user can save it wherever they want
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.download = tempInputFilename;
        link.href = url;
        link.click();
        URL.revokeObjectURL(url);

        if (progressCallback) {
            progressCallback(0.4, 'Preparing Python command...');
        }

        // Generate Python command
        // Use cluster_gaussian_splatting_voxel_fast.py from the denoise folder
        const scriptPath = window.location.href.includes('file://') 
            ? './denoise/cluster_gaussian_splatting_voxel_fast.py' 
            : '../denoise/cluster_gaussian_splatting_voxel_fast.py';
        
        // Use the downloaded filename (user will need to adjust path if needed)
        const pythonCommand = `python3 "${scriptPath}" "${tempInputFilename}" "${tempOutputFilename}" --eps ${eps} --min-samples ${minSamples} --filter-size ${filterSize}${voxelSize ? ` --voxel-size ${voxelSize}` : ''}${!useVoxelMask ? ' --no-voxel-mask' : ''} --n-jobs 1`;

        // Show popup with instructions
        await events.invoke('showPopup', {
            type: 'info',
            header: 'Python Denoising (Manual)',
            message: `Input file downloaded as "${tempInputFilename}".\n\nRun this command in your terminal (adjust paths as needed):\n\n${pythonCommand}\n\nThen click "Load Python Result" button to import the processed file.`
        });

        // Enable load result button
        if (loadResultButton) {
            loadResultButton.hidden = false;
            loadResultButton.enabled = true;
        }

        if (progressCallback) {
            progressCallback(1.0, 'Waiting for Python processing (run command in terminal)...');
        }
    } catch (error) {
        console.error('Error in manual workflow:', error);
        if (error instanceof Error) {
            throw new Error(`Failed to prepare file: ${error.message}`);
        }
        throw error;
    }
}

export { DenoisePanel };

