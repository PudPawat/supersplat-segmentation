import * as tf from '@tensorflow/tfjs';
import * as mobilenet from '@tensorflow-models/mobilenet';
import { Application } from 'playcanvas';

export class SplatClassifier {
    private model: mobilenet.MobileNet | null = null;
    private app: Application;

    constructor(app: Application) {
        this.app = app;
        this.loadModel();
    }

    async loadModel() {
        console.log('Loading AI Model...');
        // Light weight MobileNet model
        this.model = await mobilenet.load();
        console.log('AI Model Loaded!');
    }

    async guessSplat(): Promise<string> {
        if (!this.model) return "Model loading...";

        // The user needs to rotate the view to give the model a chance to see the splat
        const canvas = this.app.graphicsDevice.canvas as HTMLCanvasElement;
        
        // MobileNet returns an array of predictions: [{ className: 'waffle iron', probability: 0.9 }]
        const predictions = await this.model.classify(canvas);

        if (predictions && predictions.length > 0) {
            const bestGuess = predictions[0];
            const percentage = (bestGuess.probability * 100).toFixed(1);
            
            return `I am ${percentage}% sure this is a **${bestGuess.className}**`;
        }

        return "I have no idea what this is.";
    }
}