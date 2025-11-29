# Denoising for Gaussian Splatting

This folder contains the denoising functionality for Gaussian Splatting files.

## Files

- **denoise_server.py** - Python HTTP server for automatic denoising (recommended)
- **denoise_server.js** - Node.js HTTP server for automatic denoising (alternative)
- **cluster_gaussian_splatting_voxel_fast.py** - Fast DBSCAN clustering script for denoising

## Usage

### Option 1: Python Server (Recommended)

1. Start the Python server:
   ```bash
   cd supersplat-segmentation/denoise
   python3 denoise_server.py
   ```

2. The UI will automatically use the server when you click "Apply Denoising"

### Option 2: Node.js Server

1. Start the Node.js server:
   ```bash
   cd supersplat-segmentation/denoise
   node denoise_server.js
   ```

2. The UI will automatically use the server when you click "Apply Denoising"

### Option 3: Manual Processing

1. Export your file from the UI
2. Run the Python script manually:
   ```bash
   python3 cluster_gaussian_splatting_voxel_fast.py input.ply output.ply \
       --eps 0.02 \
       --min-samples 3 \
       --filter-size 1000 \
       --voxel-size 0.01 \
       --n-jobs 1
   ```
3. Click "Load Python Result" in the UI to import the processed file

## Default Parameters

- **EPS**: 0.02 (neighborhood radius)
- **Min Samples**: 3
- **Min Cluster Size**: 1000
- **Voxel Size**: 0.01 (0 = auto)
- **n-jobs**: 1 (single core)

## Requirements

- Python 3.8+
- numpy
- scikit-learn
- plyfile
- scipy (optional, for faster processing)

Install with:
```bash
pip install numpy scikit-learn plyfile scipy
```

