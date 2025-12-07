import { Button, Container, Label, Panel, SelectInput } from '@playcanvas/pcui';

import { Events } from '../events';
import { Splat } from '../splat';

class OptimizationPanel extends Panel {
    constructor(events: Events, args = {}) {
        args = {
            ...args,
            headerText: 'OPTIMIZATION',
            id: 'optimization-panel',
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
            id: 'optimization-controls-container',
            class: 'kmeans-controls'
        });

        // --- NEW: Mode Selection instead of Count ---
        const modeContainer = new Container({ class: 'control-parent' });
        const modeLabel = new Label({ class: 'control-label', text: 'Cleaning Mode' });
        
        const modeInput = new SelectInput({
            class: 'control-element-expand',
            defaultValue: 'light',
            options: [
                { v: 'light', t: 'Light (Safe)' },
                { v: 'heavy', t: 'Heavy (Aggressive)' }
            ]
        });

        modeContainer.append(modeLabel);
        modeContainer.append(modeInput);

        const statusLabel = new Label({
            class: 'kmeans-status',
            text: 'No splat selected',
            hidden: false
        });

        const applyButton = new Button({
            class: 'kmeans-apply-button',
            text: 'Clean Splats',
            enabled: false
        });

        controlsContainer.append(modeContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(statusLabel);
        controlsContainer.append(applyButton);

        this.content.append(controlsContainer);

        let currentSplat: Splat | null = null;
        let isProcessing = false;

        events.on('selection.changed', (selection: any) => {
            if (selection instanceof Splat) {
                currentSplat = selection;
                statusLabel.text = `Ready - ${selection.numSplats.toLocaleString()} splats`;
                applyButton.enabled = !isProcessing;
            } else {
                currentSplat = null;
                statusLabel.text = 'No splat selected';
                applyButton.enabled = false;
            }
        });

        applyButton.on('click', () => {
            if (!currentSplat || isProcessing) return;
            isProcessing = true;
            applyButton.enabled = false;
            applyButton.text = 'Processing...';
            statusLabel.text = 'Initializing...';
            
            // Send the selected mode ('light' or 'heavy')
            events.fire('optimization.start', modeInput.value, currentSplat);
        });

        events.on('optimization.progress', (message: string, percent: number) => {
            const p = Math.round(percent * 100);
            statusLabel.text = `${message} ${p > 0 ? `(${p}%)` : ''}`;
        });

        events.on('optimization.end', () => {
            isProcessing = false;
            applyButton.enabled = true;
            applyButton.text = 'Clean Splats';
            statusLabel.text = currentSplat ? `Complete! Splats: ${currentSplat.numSplats.toLocaleString()}` : 'Complete';
        });

        events.on('optimization.panel.toggle', () => {
            this.collapsed = !this.collapsed;
            events.fire('optimization.panel.visible', !this.collapsed);
        });

        events.function('optimization.panel.visible', () => {
            return !this.collapsed;
        });
        
        events.fire('optimization.panel.visible', !this.collapsed);
    }
}

export { OptimizationPanel };