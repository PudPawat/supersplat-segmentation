import { Button, Container, Label, NumericInput, Panel } from '@playcanvas/pcui';

import { Events } from '../events';
import { applyKMeansClustering, removeCluster, generateClusterColors } from '../kmeans-clustering';
import { Splat } from '../splat';
import { localize } from './localization';
import { BufferWriter } from '../serialize/writer';
import { serializePly } from '../splat-serialize';

class KMeansPanel extends Panel {
    constructor(events: Events, args = {}) {
        args = {
            ...args,
            headerText: 'K-MEANS CLUSTERING',
            id: 'kmeans-panel',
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
            id: 'kmeans-controls-container',
            class: 'kmeans-controls'
        });

        // Number of clusters
        const nClustersContainer = new Container({
            class: 'control-parent'
        });

        const nClustersLabel = new Label({
            class: 'control-label',
            text: 'Number of Clusters'
        });

        const nClustersInput = new NumericInput({
            class: 'control-element-expand',
            value: 5,
            min: 2,
            max: 100,
            precision: 0,
            step: 1
        });

        nClustersContainer.append(nClustersLabel);
        nClustersContainer.append(nClustersInput);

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
            value: 0,
            min: 0,
            max: 1000,
            precision: 6,
            step: 0.001
        });

        voxelSizeContainer.append(voxelSizeLabel);
        voxelSizeContainer.append(voxelSizeInput);

        // Max iterations
        const maxIterContainer = new Container({
            class: 'control-parent'
        });

        const maxIterLabel = new Label({
            class: 'control-label',
            text: 'Max Iterations'
        });

        const maxIterInput = new NumericInput({
            class: 'control-element-expand',
            value: 300,
            min: 10,
            max: 1000,
            precision: 0,
            step: 10
        });

        maxIterContainer.append(maxIterLabel);
        maxIterContainer.append(maxIterInput);

        // Random seed
        const seedContainer = new Container({
            class: 'control-parent'
        });

        const seedLabel = new Label({
            class: 'control-label',
            text: 'Random Seed'
        });

        const seedInput = new NumericInput({
            class: 'control-element-expand',
            value: 42,
            min: 0,
            max: 1000000,
            precision: 0,
            step: 1
        });

        seedContainer.append(seedLabel);
        seedContainer.append(seedInput);

        // Status label
        const statusLabel = new Label({
            class: 'kmeans-status',
            text: 'Ready',
            hidden: true
        });

        // Apply button
        const applyButton = new Button({
            class: 'kmeans-apply-button',
            text: 'Apply K-Means Clustering'
        });

        // Save & Load button
        const saveLoadButton = new Button({
            class: 'kmeans-save-load-button',
            text: 'Save & Load Result',
            enabled: false
        });

        // Progress container (hidden by default)
        const progressContainer = new Container({
            class: 'kmeans-progress-container',
            hidden: true
        });

        const progressLabel = new Label({
            class: 'kmeans-progress-label',
            text: ''
        });

        progressContainer.append(progressLabel);

        // Cluster list container
        const clusterListContainer = new Container({
            class: 'kmeans-cluster-list-container',
            hidden: true,
            flexDirection: 'column'
        });

        const clusterListLabel = new Label({
            class: 'control-label',
            text: 'Clusters (click Remove to make transparent)'
        });

        const clusterList = new Container({
            class: 'kmeans-cluster-list',
            flexDirection: 'column'
        });

        clusterListContainer.append(clusterListLabel);
        clusterListContainer.append(clusterList);

        controlsContainer.append(nClustersContainer);
        controlsContainer.append(voxelSizeContainer);
        controlsContainer.append(maxIterContainer);
        controlsContainer.append(seedContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(statusLabel);
        controlsContainer.append(applyButton);
        controlsContainer.append(saveLoadButton);
        controlsContainer.append(progressContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(clusterListContainer);

        this.content.append(controlsContainer);

        let currentSplat: Splat | null = null;
        let originalSplat: Splat | null = null;
        let isProcessing = false;
        let hasClustered = false;

        // Function to find the original splat (without kmeans prefix)
        const findOriginalSplat = (splat: Splat): Splat | null => {
            const filename = splat.filename || splat.name || '';
            // Check if current splat has kmeans prefix
            if (filename.includes('_kmeans_') || filename.includes('kmeans')) {
                // Find the original splat by matching the base name
                const baseName = filename.replace(/[_-]?kmeans[_-]?/gi, '').replace(/\.(ply|splat)$/i, '');
                const allSplats = events.invoke('scene.allSplats') as Splat[];
                for (const s of allSplats) {
                    const sFilename = s.filename || s.name || '';
                    const sBaseName = sFilename.replace(/\.(ply|splat)$/i, '');
                    // Check if this splat matches the original (no kmeans prefix)
                    if (sBaseName === baseName && !sFilename.includes('kmeans') && s !== splat) {
                        return s;
                    }
                }
            }
            // If no kmeans prefix, this is the original
            return splat;
        };

        // Function to update cluster list UI
        const updateClusterList = (splat: Splat) => {
            // Clear existing cluster list
            clusterList.dom.innerHTML = '';

            const clusterLabels = (splat as any).clusterLabels as Uint32Array;
            const clusterColors = (splat as any).clusterColors as Float32Array;
            const numClusters = (splat as any).numClusters as number;

            if (!clusterLabels || !clusterColors || !numClusters) {
                clusterListContainer.hidden = true;
                return;
            }

            clusterListContainer.hidden = false;

            // Count points per cluster
            const clusterCounts = new Uint32Array(numClusters);
            for (let i = 0; i < clusterLabels.length; i++) {
                clusterCounts[clusterLabels[i]]++;
            }

            // Create UI for each cluster
            for (let clusterId = 0; clusterId < numClusters; clusterId++) {
                const r = clusterColors[clusterId * 3];
                const g = clusterColors[clusterId * 3 + 1];
                const b = clusterColors[clusterId * 3 + 2];
                const count = clusterCounts[clusterId];

                // Convert RGB [0-1] to hex
                const toHex = (val: number) => {
                    const hex = Math.round(val * 255).toString(16).padStart(2, '0');
                    return hex;
                };
                const colorHex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;

                const clusterItem = new Container({
                    class: 'kmeans-cluster-item',
                    flexDirection: 'row',
                    alignItems: 'center'
                });

                // Color swatch
                const colorSwatch = document.createElement('div');
                colorSwatch.style.width = '20px';
                colorSwatch.style.height = '20px';
                colorSwatch.style.backgroundColor = colorHex;
                colorSwatch.style.border = '1px solid #ccc';
                colorSwatch.style.marginRight = '8px';
                colorSwatch.style.flexShrink = '0';

                // Cluster info label
                const clusterInfo = new Label({
                    class: 'kmeans-cluster-info',
                    text: `Cluster ${clusterId}: ${count.toLocaleString()} points`,
                    flex: true
                });

                // Remove button
                const removeButton = new Button({
                    class: 'kmeans-cluster-remove',
                    text: 'Remove',
                    width: 80
                });

                removeButton.on('click', () => {
                    try {
                        // Find original splat
                        const original = findOriginalSplat(splat);
                        
                        // Remove cluster from current splat
                        removeCluster(splat, clusterId, original || undefined);
                        
                        // Update cluster list
                        updateClusterList(splat);
                        
                        statusLabel.hidden = false;
                        statusLabel.text = `Removed cluster ${clusterId}`;
                    } catch (error) {
                        console.error('Error removing cluster:', error);
                        statusLabel.hidden = false;
                        statusLabel.text = `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
                    }
                });

                clusterItem.dom.appendChild(colorSwatch);
                clusterItem.append(clusterInfo);
                clusterItem.append(removeButton);
                clusterList.append(clusterItem);
            }
        };

        // Update current splat when selection changes
        events.on('selection.changed', (selection: any) => {
            if (selection instanceof Splat) {
                currentSplat = selection;
                originalSplat = findOriginalSplat(selection);
                statusLabel.hidden = false;
                
                // Check if this splat has been clustered
                const hasClusterLabels = !!(selection as any).clusterLabels;
                if (hasClusterLabels) {
                    hasClustered = true;
                    saveLoadButton.enabled = true;
                    // Update cluster list to show clusters for this splat
                    updateClusterList(selection);
                } else {
                    hasClustered = false;
                    saveLoadButton.enabled = false;
                    clusterListContainer.hidden = true;
                }
                
                statusLabel.text = `Ready - ${selection.numSplats.toLocaleString()} splats`;
            } else {
                // Don't hide cluster list if we have a clustered splat
                if (!hasClustered || !currentSplat) {
                    currentSplat = null;
                    originalSplat = null;
                    statusLabel.hidden = false;
                    statusLabel.text = 'No splat selected';
                    hasClustered = false;
                    saveLoadButton.enabled = false;
                    clusterListContainer.hidden = true;
                }
            }
        });

        // Apply K-Means clustering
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
                const nClusters = Math.floor(nClustersInput.value);
                const voxelSize = voxelSizeInput.value > 0 ? voxelSizeInput.value : null;
                const maxIter = Math.floor(maxIterInput.value);
                const seed = Math.floor(seedInput.value);

                await applyKMeansClustering(
                    currentSplat,
                    nClusters,
                    voxelSize,
                    maxIter,
                    seed,
                    (progress, message) => {
                        progressLabel.text = `${Math.round(progress * 100)}% - ${message}`;
                        // Force UI update
                        if (currentSplat) {
                            currentSplat.scene.forceRender = true;
                        }
                    }
                );

                statusLabel.hidden = false;
                statusLabel.text = `Complete! Applied ${nClusters} clusters`;
                progressContainer.hidden = true;
                hasClustered = true;
                saveLoadButton.enabled = true;
                
                // Update cluster list
                updateClusterList(currentSplat);
            } catch (error) {
                console.error('K-Means clustering error:', error);
                statusLabel.hidden = false;
                statusLabel.text = `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
                progressContainer.hidden = true;
            } finally {
                isProcessing = false;
                applyButton.enabled = true;
                applyButton.text = 'Apply K-Means Clustering';
            }
        });

        // Save & Load button handler
        saveLoadButton.on('click', async () => {
            if (!currentSplat || !hasClustered || isProcessing) {
                return;
            }

            isProcessing = true;
            saveLoadButton.enabled = false;
            saveLoadButton.text = 'Saving...';
            statusLabel.hidden = false;
            statusLabel.text = 'Saving clustered result...';

            try {
                // Get original filename and create new filename
                const originalFilename = currentSplat.filename || currentSplat.name || 'splat';
                const baseName = originalFilename.replace(/\.(ply|splat)$/i, '');
                const extension = originalFilename.match(/\.(ply|splat)$/i)?.[1] || 'ply';
                const newFilename = `_kmeans_${baseName}.${extension}`;

                // Create a buffer writer to collect the PLY data
                const bufferWriter = new BufferWriter();
                
                // Serialize the splat to PLY format
                await serializePly(
                    [currentSplat],
                    {
                        maxSHBands: 3,
                        selected: false,
                        minOpacity: 0,
                        removeInvalid: false,
                        keepStateData: false,
                        keepWorldTransform: false,
                        keepColorTint: true // Keep the K-Means colors
                    },
                    bufferWriter
                );

                // Get the buffers and create a blob
                const buffers = bufferWriter.close();
                const blob = new Blob(buffers as unknown as ArrayBuffer[], { type: 'application/octet-stream' });
                
                // Create a File object from the blob
                const file = new File([blob], newFilename, { type: 'application/octet-stream' });

                statusLabel.text = 'Loading saved file...';

                // Import the file
                const importedSplats = await events.invoke('import', [{
                    filename: newFilename,
                    contents: file
                }]) as Splat[];

                if (importedSplats && importedSplats.length > 0) {
                    statusLabel.text = `Saved and loaded: ${newFilename}`;
                } else {
                    statusLabel.text = 'Error: Failed to load saved file';
                }
            } catch (error) {
                console.error('Save & Load error:', error);
                statusLabel.text = `Error: ${error instanceof Error ? error.message : 'Unknown error'}`;
            } finally {
                isProcessing = false;
                saveLoadButton.enabled = hasClustered;
                saveLoadButton.text = 'Save & Load Result';
            }
        });

        // Toggle panel visibility
        events.on('kmeansPanel.toggle', () => {
            this.collapsed = !this.collapsed;
            events.fire('kmeansPanel.visible', !this.collapsed);
        });

        events.function('kmeansPanel.visible', () => {
            return !this.collapsed;
        });

        // Fire initial visibility state
        events.fire('kmeansPanel.visible', !this.collapsed);
    }
}

export { KMeansPanel };

