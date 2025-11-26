import { Button, Container, Label, NumericInput, Panel } from '@playcanvas/pcui';

import { Events } from '../events';
import { applyKMeansClustering } from '../kmeans-clustering';
import { Splat } from '../splat';
import { localize } from './localization';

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

        controlsContainer.append(nClustersContainer);
        controlsContainer.append(voxelSizeContainer);
        controlsContainer.append(maxIterContainer);
        controlsContainer.append(seedContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(statusLabel);
        controlsContainer.append(applyButton);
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

