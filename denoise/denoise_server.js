#!/usr/bin/env node
/**
 * Simple HTTP server to execute Python denoising script
 * Run: node denoise_server.js
 * Then the UI can automatically call Python via HTTP
 */

const http = require('http');
const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs').promises;
const path = require('path');

const execAsync = promisify(exec);
const PORT = 8080;

const server = http.createServer(async (req, res) => {
    // Enable CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    if (req.method === 'POST' && req.url === '/denoise') {
        try {
            const chunks = [];
            for await (const chunk of req) {
                chunks.push(chunk);
            }
            const buffer = Buffer.concat(chunks);

            // Use a simple multipart parser
            const contentType = req.headers['content-type'] || '';
            const boundary = contentType.split('boundary=')[1];
            if (!boundary) {
                throw new Error('No boundary in content-type');
            }

            // Parse multipart form data
            const parts = buffer.toString('binary').split(`--${boundary}`);
            let inputFile = null;
            let eps = 0.02;
            let minSamples = 3;
            let filterSize = 1000;
            let voxelSize = 0.01;
            let useVoxelMask = true;

            for (const part of parts) {
                if (!part.trim() || part.includes('--')) continue;
                
                const headerEnd = part.indexOf('\r\n\r\n');
                if (headerEnd === -1) continue;
                
                const headers = part.substring(0, headerEnd);
                const body = part.substring(headerEnd + 4);
                
                if (headers.includes('name="file"')) {
                    const filenameMatch = headers.match(/filename="([^"]+)"/);
                    const filename = filenameMatch ? filenameMatch[1] : 'input.ply';
                    // Remove trailing \r\n from body
                    const fileData = body.replace(/\r\n$/, '');
                    inputFile = { data: Buffer.from(fileData, 'binary'), filename };
                } else if (headers.includes('name="eps"')) {
                    eps = parseFloat(body.trim());
                } else if (headers.includes('name="min_samples"')) {
                    minSamples = parseInt(body.trim());
                } else if (headers.includes('name="filter_size"')) {
                    filterSize = parseInt(body.trim());
                } else if (headers.includes('name="voxel_size"') && body.trim()) {
                    voxelSize = parseFloat(body.trim());
                } else if (headers.includes('name="use_voxel_mask"')) {
                    useVoxelMask = body.trim() === 'true';
                }
            }

            if (!inputFile) {
                throw new Error('No file provided');
            }

            // Save input file temporarily
            const tempDir = path.join(__dirname, 'temp_denoise');
            await fs.mkdir(tempDir, { recursive: true });
            const inputPath = path.join(tempDir, inputFile.filename);
            const outputPath = path.join(tempDir, inputFile.filename.replace('_input', '_output').replace('input', 'output'));

            await fs.writeFile(inputPath, inputFile.data);

            // Build Python command - use cluster_gaussian_splatting_voxel_fast.py
            // Script should be in the same directory as this server
            let scriptPath = path.join(__dirname, 'cluster_gaussian_splatting_voxel_fast.py');
            const fs = require('fs');
            if (!fs.existsSync(scriptPath)) {
                // Try parent directory (in case script is in root of supersplat)
                scriptPath = path.join(__dirname, '..', '..', 'cluster_gaussian_splatting_voxel_fast.py');
            }
            let cmd = `python3 "${scriptPath}" "${inputPath}" "${outputPath}" --eps ${eps} --min-samples ${minSamples} --filter-size ${filterSize}`;
            if (voxelSize) {
                cmd += ` --voxel-size ${voxelSize}`;
            }
            if (!useVoxelMask) {
                cmd += ' --no-voxel-mask';
            }
            cmd += ' --n-jobs 1';  // Use single CPU core

            // Execute Python script
            console.log(`Executing: ${cmd}`);
            let stdout, stderr;
            try {
                const result = await execAsync(cmd, { cwd: __dirname, maxBuffer: 10 * 1024 * 1024 });
                stdout = result.stdout;
                stderr = result.stderr;
            } catch (execError) {
                // execAsync throws if exit code is non-zero, but we still want to check output
                stdout = execError.stdout || '';
                stderr = execError.stderr || '';
                console.error('Python script execution error:', execError.message);
                if (stdout) console.log('Python stdout:', stdout);
                if (stderr) console.error('Python stderr:', stderr);
                // Continue to check if output file was created anyway
            }

            // Log Python output
            if (stdout) {
                console.log('Python stdout:', stdout);
            }
            if (stderr) {
                // Show stderr even if it contains warnings - important for debugging
                console.log('Python stderr:', stderr);
            }

            // Verify output file exists and is different from input
            try {
                const outputStats = await fs.stat(outputPath);
                const inputStats = await fs.stat(inputPath);
                
                console.log(`Input file: ${inputPath} (${inputStats.size} bytes)`);
                console.log(`Output file: ${outputPath} (${outputStats.size} bytes)`);
                
                if (outputStats.size === 0) {
                    throw new Error(`Output file is empty! Python script may have failed. Check stderr: ${stderr}`);
                }
                
                if (outputStats.size >= inputStats.size * 0.99) {
                    // Allow 1% tolerance for file format differences
                    console.warn(`Warning: Output file size (${outputStats.size}) is similar to input size (${inputStats.size}). Denoising may not have worked.`);
                    console.warn(`Check Python output above for errors or warnings.`);
                } else {
                    console.log(`Success: Input ${inputStats.size} bytes -> Output ${outputStats.size} bytes (removed ${inputStats.size - outputStats.size} bytes, ${((1 - outputStats.size / inputStats.size) * 100).toFixed(1)}% reduction)`);
                }
            } catch (statError) {
                if (statError.code === 'ENOENT') {
                    throw new Error(`Output file not found: ${outputPath}. Python script may have failed. Check Python output above.`);
                }
                throw new Error(`Cannot access output file: ${statError.message}`);
            }

            // Read output file
            const outputData = await fs.readFile(outputPath);

            // Clean up temp files (keep for debugging if error occurred)
            // await fs.unlink(inputPath).catch(() => {});
            // await fs.unlink(outputPath).catch(() => {});

            // Send response
            res.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': `attachment; filename="${path.basename(outputPath)}"`
            });
            res.end(outputData);

        } catch (error) {
            console.error('Error:', error);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: error.message }));
        }
    } else {
        res.writeHead(404);
        res.end('Not found');
    }
});

server.listen(PORT, () => {
    console.log(`Denoising server running on http://localhost:${PORT}`);
    console.log('The UI can now automatically execute Python denoising!');
});

