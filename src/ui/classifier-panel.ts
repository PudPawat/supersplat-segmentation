import { Button, Container, Label, Panel } from '@playcanvas/pcui';
import { Events } from '../events';
import { Splat } from '../splat';

import * as tf from '@tensorflow/tfjs';
import '@tensorflow/tfjs-backend-cpu';
import '@tensorflow/tfjs-backend-webgl';
import * as mobilenet from '@tensorflow-models/mobilenet';
// --------------------------

class ClassifierPanel extends Panel {
    model: mobilenet.MobileNet | null = null;
    isLoadingModel = false;
    viewfinder: HTMLDivElement | null = null;

    constructor(events: Events, args = {}) {
        args = {
            ...args,
            headerText: 'AI CLASSIFIER',
            id: 'classifier-panel',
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
            id: 'classifier-controls-container',
            class: 'classifier-controls'
        });

        // --- 1. GREEN TARGET BOX
        this.viewfinder = document.createElement('div');
        this.viewfinder.id = 'ai-viewfinder';
        Object.assign(this.viewfinder.style, {
            position: 'absolute',
            top: '50%',
            left: '50%',
            width: '224px',
            height: '224px',
            transform: 'translate(-50%, -50%)',
            border: '2px solid #00ff00',
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.5)', 
            pointerEvents: 'none',
            display: 'none',
            zIndex: '100' 
        });

        // --- CONTROLS ---
        const instructionLabel = new Label({
            class: 'control-label',
            text: '1. Show Target Box.\n2. Center object.\n3. Identify.'
        });
        const instructionWrapper = new Container({ class: 'control-parent' });
        instructionWrapper.append(instructionLabel);
        controlsContainer.append(instructionWrapper);

        // Toggle Button
        const toggleTargetBtn = new Button({
            class: 'classifier-apply-button',
            text: 'Show Target Box',
            enabled: true
        });

        toggleTargetBtn.on('click', () => {
            if (this.viewfinder) {
                // This ensures the box moves with the UI and aligns with the camera center.
                const canvasContainer = document.getElementById('canvas-container');
                if (canvasContainer && this.viewfinder.parentNode !== canvasContainer) {
                    canvasContainer.appendChild(this.viewfinder);
                    if (window.getComputedStyle(canvasContainer).position === 'static') {
                        canvasContainer.style.position = 'relative';
                    }
                }

                const isHidden = this.viewfinder.style.display === 'none';
                this.viewfinder.style.display = isHidden ? 'block' : 'none';
                toggleTargetBtn.text = isHidden ? 'Show Target Box' : 'Hide Target Box';
            }
        });

        const identifyButton = new Button({
            class: 'classifier-apply-button',
            text: 'Identify Object', 
            enabled: true 
        });

        const statusLabel = new Label({
            class: 'classifier-status',
            text: 'Ready',
            hidden: true
        });

        const previewContainer = new Container({
            class: 'control-parent',
            hidden: true,
            flexDirection: 'column',
            alignItems: 'center'
        });
        
        const previewLabel = new Label({ class: 'control-label', text: 'AI Vision (Cropped):' });
        const previewCanvasWrapper = new Container({ style: 'margin-top: 5px;' });
        
        previewContainer.append(previewLabel);
        previewContainer.append(previewCanvasWrapper);

        const resultContainer = new Container({
            class: 'control-parent',
            hidden: true,
            flexDirection: 'column'
        });
        
        const resultTextLabel = new Label({ class: 'control-label', text: '' });
        const confidenceLabel = new Label({ class: 'control-label', text: '' });

        resultContainer.append(resultTextLabel);
        resultContainer.append(confidenceLabel);

        // --- LAYOUT ---
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(toggleTargetBtn);
        controlsContainer.append(identifyButton);
        controlsContainer.append(statusLabel);
        controlsContainer.append(previewContainer);
        controlsContainer.append(new Container({ class: 'control-separator' }));
        controlsContainer.append(resultContainer);

        this.content.append(controlsContainer);

        let currentSplat: Splat | null = null;
        let isProcessing = false;

        identifyButton.on('click', async () => {
            if (isProcessing) return;

            const scene = window.scene; 
            const app = scene?.app;
            const canvas = document.getElementById('canvas') as HTMLCanvasElement;

            if (!canvas || !app) {
                statusLabel.hidden = false;
                statusLabel.text = 'Error: App/Canvas not found';
                return;
            }

            isProcessing = true;
            identifyButton.enabled = false;
            identifyButton.text = 'Processing...';
            statusLabel.hidden = false;
            resultContainer.hidden = true;

            try {
                if (!this.model) {
                    identifyButton.text = 'Starting AI...';
                    statusLabel.text = 'Loading Engine...';
                    if (!tf.findBackend('cpu')) require('@tensorflow/tfjs-backend-cpu');
                    await tf.setBackend('cpu');
                    await tf.ready();
                    identifyButton.text = 'Loading Model...';
                    this.model = await mobilenet.load();
                }

                identifyButton.text = 'Capturing...';
                statusLabel.text = 'Scanning Target...';

                // 3. CAPTURE & CROP
                
                const captureAndClassify = () => {
                    try {
                        const aiCanvas = document.createElement('canvas');
                        aiCanvas.width = 224;
                        aiCanvas.height = 224;
                        const ctx = aiCanvas.getContext('2d');

                        if (!ctx) throw new Error('2D Context failed');

                        // B. Calculate Center Crop
                        const screenW = canvas.width;
                        const screenH = canvas.height;
                        
                        // We calculate the crop based on the PHYSICAL pixels of the canvas
                        const dpr = window.devicePixelRatio || 1;
                        
                        // Use a fixed 224 crop size relative to the canvas internal resolution.
                        const sourceSize = Math.min(screenW, screenH) * 0.5; 
                        
                        const sx = (screenW - sourceSize) / 2;
                        const sy = (screenH - sourceSize) / 2;

                        // C. Draw the Crop
                        // drawImage(source, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight)
                        ctx.drawImage(canvas, sx, sy, sourceSize, sourceSize, 0, 0, 224, 224);

                        // D. Show Debug Preview
                        previewCanvasWrapper.dom.innerHTML = '';
                        aiCanvas.style.width = '120px';
                        aiCanvas.style.height = '120px';
                        aiCanvas.style.border = '2px solid #00ff00';
                        previewCanvasWrapper.dom.appendChild(aiCanvas);
                        previewContainer.hidden = false;

                        // E. Classify
                        statusLabel.text = 'Thinking...';
                        const imgEl = tf.browser.fromPixels(aiCanvas);
                        
                        this.model!.classify(imgEl).then((results) => {
                            imgEl.dispose();
                            
                            if (results && results.length > 0) {
                                const top = results[0];
                                const confidence = (top.probability * 100).toFixed(1);
                                
                                statusLabel.text = 'Done!';
                                resultContainer.hidden = false;
                                resultTextLabel.text = `Object: ${top.className}`;
                                confidenceLabel.text = `Confidence: ${confidence}%`;
                            } else {
                                statusLabel.text = 'Unsure.';
                            }
                            isProcessing = false;
                            identifyButton.enabled = true;
                            identifyButton.text = 'Identify Object';
                        });

                    } catch (e) {
                        console.error(e);
                        statusLabel.text = 'Error';
                        isProcessing = false;
                        identifyButton.enabled = true;
                    }
                };

                app.renderNextFrame = true;
                app.once('frameend', captureAndClassify);

            } catch (error) {
                console.error('Classifier error:', error);
                statusLabel.hidden = false;
                statusLabel.text = 'Startup Error';
                isProcessing = false;
                identifyButton.enabled = true;
                identifyButton.text = 'Identify Object';
            }
        });

        this.on('destroy', () => {
            if (this.viewfinder && this.viewfinder.parentNode) {
                this.viewfinder.parentNode.removeChild(this.viewfinder);
            }
        });

        events.on('classifierPanel.toggle', () => {
            this.collapsed = !this.collapsed;
            events.fire('classifierPanel.visible', !this.collapsed);
        });
        events.function('classifierPanel.visible', () => { return !this.collapsed; });
        events.fire('classifierPanel.visible', !this.collapsed);
    }
}

export { ClassifierPanel };