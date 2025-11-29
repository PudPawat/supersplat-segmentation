#!/usr/bin/env python3
"""
Fast DBSCAN clustering for Gaussian Splatting PLY files using voxel grid downsampling
OPTIMIZED VERSION - Faster processing with parallel operations and memory optimizations
"""

import sys
import numpy as np
import argparse
from pathlib import Path
from scipy.spatial import cKDTree
from sklearn.cluster import DBSCAN

try:
    from plyfile import PlyData, PlyElement
except ImportError:
    print("Error: plyfile not installed. Install with: pip install plyfile")
    sys.exit(1)

try:
    from load_gaussian_splatting_ply import load_gaussian_splatting_ply
except ImportError:
    # Fallback: use basic PLY loading
    def load_gaussian_splatting_ply(ply_path):
        ply = PlyData.read(ply_path)
        vertex = ply['vertex'].data
        
        data = {}
        prop_names = vertex.dtype.names
        
        # Position
        if 'x' in prop_names and 'y' in prop_names and 'z' in prop_names:
            data['position'] = np.column_stack([
                vertex['x'], vertex['y'], vertex['z']
            ]).astype(np.float32)
        
        # Extract all other properties
        for key in ['normal', 'sh_dc', 'opacity', 'scale', 'rotation']:
            if key == 'normal' and all(f'n{n}' in prop_names for n in ['x', 'y', 'z']):
                data['normal'] = np.column_stack([
                    vertex['nx'], vertex['ny'], vertex['nz']
                ]).astype(np.float32)
            elif key == 'sh_dc' and all(f'f_dc_{i}' in prop_names for i in range(3)):
                data['sh_dc'] = np.column_stack([
                    vertex['f_dc_0'], vertex['f_dc_1'], vertex['f_dc_2']
                ]).astype(np.float32)
            elif key == 'opacity' and 'opacity' in prop_names:
                data['opacity'] = vertex['opacity'].astype(np.float32)
            elif key == 'scale' and all(f'scale_{i}' in prop_names for i in range(3)):
                data['scale'] = np.column_stack([
                    vertex['scale_0'], vertex['scale_1'], vertex['scale_2']
                ]).astype(np.float32)
            elif key == 'rotation' and all(f'rot_{i}' in prop_names for i in range(4)):
                data['rotation'] = np.column_stack([
                    vertex['rot_0'], vertex['rot_1'], vertex['rot_2'], vertex['rot_3']
                ]).astype(np.float32)
        
        return data


# Define save function at module level (always available)
def save_gaussian_splatting_ply(data, output_path):
    """Save Gaussian Splatting data to PLY file"""
    if 'position' not in data:
        raise ValueError("Data must contain 'position' field")
    
    num_points = len(data['position'])
    if num_points == 0:
        raise ValueError(f"Cannot save PLY file with 0 points!")
    
    # Create structured array for PLY
    dtype_list = [
        ('x', 'f4'), ('y', 'f4'), ('z', 'f4'),
        ('nx', 'f4'), ('ny', 'f4'), ('nz', 'f4'),
        ('f_dc_0', 'f4'), ('f_dc_1', 'f4'), ('f_dc_2', 'f4'),
        ('opacity', 'f4'),
        ('scale_0', 'f4'), ('scale_1', 'f4'), ('scale_2', 'f4'),
        ('rot_0', 'f4'), ('rot_1', 'f4'), ('rot_2', 'f4'), ('rot_3', 'f4')
    ]
    
    vertex_array = np.empty(num_points, dtype=dtype_list)
    
    # Fill in data (vectorized operations)
    vertex_array['x'] = data['position'][:, 0]
    vertex_array['y'] = data['position'][:, 1]
    vertex_array['z'] = data['position'][:, 2]
    
    if 'normal' in data:
        vertex_array['nx'] = data['normal'][:, 0]
        vertex_array['ny'] = data['normal'][:, 1]
        vertex_array['nz'] = data['normal'][:, 2]
    else:
        vertex_array['nx'] = 0.0
        vertex_array['ny'] = 0.0
        vertex_array['nz'] = 0.0
    
    if 'sh_dc' in data:
        vertex_array['f_dc_0'] = data['sh_dc'][:, 0]
        vertex_array['f_dc_1'] = data['sh_dc'][:, 1]
        vertex_array['f_dc_2'] = data['sh_dc'][:, 2]
    else:
        vertex_array['f_dc_0'] = 0.0
        vertex_array['f_dc_1'] = 0.0
        vertex_array['f_dc_2'] = 0.0
    
    if 'opacity' in data:
        vertex_array['opacity'] = data['opacity']
    else:
        vertex_array['opacity'] = 0.0
    
    if 'scale' in data:
        vertex_array['scale_0'] = data['scale'][:, 0]
        vertex_array['scale_1'] = data['scale'][:, 1]
        vertex_array['scale_2'] = data['scale'][:, 2]
    else:
        vertex_array['scale_0'] = 0.0
        vertex_array['scale_1'] = 0.0
        vertex_array['scale_2'] = 0.0
    
    if 'rotation' in data:
        vertex_array['rot_0'] = data['rotation'][:, 0]
        vertex_array['rot_1'] = data['rotation'][:, 1]
        vertex_array['rot_2'] = data['rotation'][:, 2]
        vertex_array['rot_3'] = data['rotation'][:, 3]
    else:
        vertex_array['rot_0'] = 1.0
        vertex_array['rot_1'] = 0.0
        vertex_array['rot_2'] = 0.0
        vertex_array['rot_3'] = 0.0
    
    vertex_element = PlyElement.describe(vertex_array, 'vertex')
    PlyData([vertex_element], text=False).write(output_path)


def create_voxel_grid_fast(positions, voxel_size):
    """
    OPTIMIZED: Fast voxel grid creation using vectorized operations
    Returns voxel centers and mapping for clustering
    """
    # Compute bounding box (vectorized)
    min_coords = positions.min(axis=0)
    
    # Compute voxel coordinates (vectorized)
    point_to_voxel = np.floor((positions - min_coords) / voxel_size).astype(np.int32)
    
    # Get unique voxels using numpy unique (faster than dict)
    unique_voxels, inverse_indices = np.unique(point_to_voxel, axis=0, return_inverse=True)
    
    # Compute voxel centers (vectorized)
    voxel_centers = (unique_voxels + 0.5) * voxel_size + min_coords
    
    # Create mapping: point index -> voxel index
    # Use inverse_indices from unique
    point_to_voxel_idx = inverse_indices
    
    # Create reverse mapping: voxel index -> list of point indices (for reference, not always needed)
    # Use argsort for efficient grouping
    sorted_indices = np.argsort(inverse_indices)
    voxel_to_points = {}
    current_voxel = -1
    start_idx = 0
    
    for i, voxel_idx in enumerate(inverse_indices[sorted_indices]):
        if voxel_idx != current_voxel:
            if current_voxel >= 0:
                voxel_to_points[current_voxel] = sorted_indices[start_idx:i]
            current_voxel = voxel_idx
            start_idx = i
    if current_voxel >= 0:
        voxel_to_points[current_voxel] = sorted_indices[start_idx:]
    
    return voxel_centers, point_to_voxel_idx, voxel_to_points, unique_voxels


def cluster_gaussian_splatting_voxel_fast(input_path, output_path,
                                         eps=0.05, min_samples=10, filter_size=10000,
                                         voxel_size=None, use_voxel_mask=True,
                                         n_jobs=-1):
    """
    Fast DBSCAN clustering with optimizations:
    - Optimized voxel grid creation
    - Parallel DBSCAN (if sklearn supports it)
    - Memory-efficient operations
    - Vectorized computations
    """
    import time
    start_time = time.time()
    
    print(f"Fast DBSCAN Clustering for Gaussian Splatting")
    print("=" * 60)
    print(f"Input: {input_path}")
    print(f"Output: {output_path}")
    print(f"Parameters:")
    print(f"  eps: {eps}")
    print(f"  min_samples: {min_samples}")
    print(f"  filter_size: {filter_size}")
    print(f"  voxel_size: {voxel_size if voxel_size else 'auto'}")
    print(f"  use_voxel_mask: {use_voxel_mask}")
    print(f"  n_jobs: {n_jobs}")
    print("-" * 60)
    
    # Step 1: Load PLY file
    load_start = time.time()
    print(f"\n[1/7] Loading PLY file...")
    data = load_gaussian_splatting_ply(input_path)
    if data is None:
        print("Failed to load PLY file!")
        return None, None, None
    
    positions = data['position']
    num_points_original = len(positions)
    print(f"  ✓ Loaded {num_points_original:,} points ({time.time() - load_start:.2f}s)")
    
    # Step 2: Auto-determine voxel size if not provided
    if voxel_size is None:
        # Use 0.1% of bounding box diagonal as default
        bbox_size = np.linalg.norm(positions.max(axis=0) - positions.min(axis=0))
        voxel_size = bbox_size * 0.001
        print(f"  Auto voxel size: {voxel_size:.6f}")
    
    # Step 3: Create voxel grid (OPTIMIZED)
    voxel_start = time.time()
    print(f"\n[2/7] Creating voxel grid (optimized)...")
    voxel_centers, point_to_voxel_idx, voxel_to_points, unique_voxels = create_voxel_grid_fast(
        positions, voxel_size
    )
    num_voxels = len(voxel_centers)
    downsampling_ratio = num_points_original / num_voxels if num_voxels > 0 else 1.0
    print(f"  ✓ Created {num_voxels:,} unique voxels ({downsampling_ratio:.1f}x downsampling, {time.time() - voxel_start:.2f}s)")
    
    # Step 4: DBSCAN on voxel centers (OPTIMIZED with parallel processing)
    dbscan_start = time.time()
    print(f"\n[3/7] Running DBSCAN on voxel centers (eps={eps}, min_samples={min_samples})...")
    print(f"  Using {num_voxels:,} voxel centers instead of {num_points_original:,} points")
    
    # Use n_jobs for parallel processing if available
    try:
        dbscan = DBSCAN(eps=eps, min_samples=min_samples, n_jobs=n_jobs, algorithm='auto')
    except TypeError:
        # Older sklearn versions don't support n_jobs
        dbscan = DBSCAN(eps=eps, min_samples=min_samples, algorithm='auto')
    
    voxel_labels = dbscan.fit_predict(voxel_centers)
    
    num_clusters = len(set(voxel_labels)) - (1 if -1 in voxel_labels else 0)
    num_noise_voxels = (voxel_labels == -1).sum()
    print(f"  ✓ Found {num_clusters:,} clusters, {num_noise_voxels:,} noise voxels ({time.time() - dbscan_start:.2f}s)")
    
    # Step 5: Map cluster labels from voxels to original points (OPTIMIZED)
    mapping_start = time.time()
    print(f"\n[4/7] Mapping cluster labels to original points...")
    
    # Vectorized mapping: each point gets the label of its voxel
    point_labels = voxel_labels[point_to_voxel_idx]
    
    print(f"  ✓ Mapped labels ({time.time() - mapping_start:.2f}s)")
    
    # Step 6: Filter clusters by size (OPTIMIZED)
    filter_start = time.time()
    print(f"\n[5/7] Filtering clusters (size >= {filter_size})...")
    
    # Count points per cluster (vectorized)
    unique_labels, counts = np.unique(point_labels, return_counts=True)
    cluster_sizes = dict(zip(unique_labels, counts))
    
    # Filter clusters (vectorized)
    labels_to_keep = np.array([label for label, size in cluster_sizes.items() 
                               if label != -1 and size >= filter_size])
    
    if len(labels_to_keep) == 0:
        print(f"  WARNING: No clusters meet size threshold {filter_size}!")
        print(f"  Largest cluster size: {max(cluster_sizes.values()) if cluster_sizes else 0}")
        print(f"  Try lowering --filter-size")
        return None, None, None
    
    # Create keep mask (vectorized)
    keep_mask = np.isin(point_labels, labels_to_keep)
    
    num_points_filtered = keep_mask.sum()
    num_clusters_kept = len(labels_to_keep)
    print(f"  ✓ Kept {num_clusters_kept:,} clusters with {num_points_filtered:,} points "
          f"({100*num_points_filtered/num_points_original:.1f}%, {time.time() - filter_start:.2f}s)")
    
    # Step 7: Apply voxel mask AND logic if enabled (OPTIMIZED)
    if use_voxel_mask:
        mask_start = time.time()
        print(f"\n[6/7] Applying voxel mask AND logic...")
        
        # Create voxel mask: only keep points in occupied voxels (fully vectorized)
        # Get voxel indices of kept points
        kept_voxel_indices = point_to_voxel_idx[keep_mask]
        occupied_voxel_set = set(kept_voxel_indices)
        
        # Vectorized check using numpy isin (much faster than list comprehension)
        voxel_mask = np.isin(point_to_voxel_idx, list(occupied_voxel_set))
        
        # Vectorized AND operation
        keep_mask = keep_mask & voxel_mask
        
        num_after_mask = keep_mask.sum()
        print(f"  ✓ After voxel mask: {num_after_mask:,} points ({time.time() - mask_start:.2f}s)")
    
    # Step 8: Prepare filtered data (OPTIMIZED - vectorized indexing)
    data_start = time.time()
    print(f"\n[7/7] Preparing filtered data...")
    
    filtered_data = {}
    filtered_data['position'] = data['position'][keep_mask]
    
    # Vectorized field extraction
    for key in ['normal', 'sh_dc', 'opacity', 'scale', 'rotation']:
        if key in data:
            if isinstance(data[key], np.ndarray):
                if len(data[key].shape) == 1:
                    filtered_data[key] = data[key][keep_mask]
                elif len(data[key].shape) == 2:
                    filtered_data[key] = data[key][keep_mask, :]
                else:
                    filtered_data[key] = data[key]
            else:
                filtered_data[key] = data[key]
    
    # Ensure all required fields exist
    num_points = len(filtered_data['position'])
    required_fields = {
        'normal': (3,),
        'sh_dc': (3,),
        'opacity': (),
        'scale': (3,),
        'rotation': (4,)
    }
    
    for field_name, shape in required_fields.items():
        if field_name not in filtered_data:
            if len(shape) == 0:
                filtered_data[field_name] = np.zeros(num_points, dtype=np.float32)
            elif shape[0] == 3:
                filtered_data[field_name] = np.zeros((num_points, 3), dtype=np.float32)
            elif shape[0] == 4:
                filtered_data[field_name] = np.zeros((num_points, 4), dtype=np.float32)
                filtered_data[field_name][:, 0] = 1.0
    
    # Ensure rotation is correct
    if filtered_data['rotation'].shape != (num_points, 4):
        filtered_data['rotation'] = np.zeros((num_points, 4), dtype=np.float32)
        filtered_data['rotation'][:, 0] = 1.0
    
    print(f"  ✓ Prepared {num_points:,} points ({time.time() - data_start:.2f}s)")
    
    # Step 9: Save PLY file
    save_start = time.time()
    print(f"\nSaving clustered PLY: {output_path}")
    save_gaussian_splatting_ply(filtered_data, output_path)
    print(f"  ✓ Saved ({time.time() - save_start:.2f}s)")
    
    total_time = time.time() - start_time
    print(f"\n{'='*60}")
    print(f"✓ Processing complete!")
    print(f"  Total time: {total_time:.2f}s")
    print(f"  Original points: {num_points_original:,}")
    print(f"  Filtered points: {num_points:,} ({100*num_points/num_points_original:.1f}%)")
    print(f"  Removed: {num_points_original - num_points:,} ({100*(num_points_original - num_points)/num_points_original:.1f}%)")
    print(f"  Speed: {num_points_original/total_time:,.0f} points/second")
    
    return filtered_data, keep_mask, point_labels


def main():
    parser = argparse.ArgumentParser(
        description="Fast DBSCAN clustering for Gaussian Splatting PLY files (OPTIMIZED)",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  # Basic clustering with auto voxel size
  python3 cluster_gaussian_splatting_voxel_fast.py input.ply output.ply --eps 0.05 --min-samples 10 --filter-size 10000

  # Custom voxel size for faster processing
  python3 cluster_gaussian_splatting_voxel_fast.py input.ply output.ply --eps 0.05 --voxel-size 0.01

  # Use all CPU cores for parallel processing
  python3 cluster_gaussian_splatting_voxel_fast.py input.ply output.ply --n-jobs -1

  # Disable voxel mask AND logic
  python3 cluster_gaussian_splatting_voxel_fast.py input.ply output.ply --no-voxel-mask
        """
    )
    
    parser.add_argument('input', type=str, help='Input PLY file')
    parser.add_argument('output', type=str, help='Output PLY file')
    parser.add_argument('--eps', type=float, default=0.05,
                       help='DBSCAN eps parameter (default: 0.05)')
    parser.add_argument('--min-samples', type=int, default=10,
                       help='DBSCAN min_samples parameter (default: 10)')
    parser.add_argument('--filter-size', type=int, default=10000,
                       help='Minimum cluster size to keep (default: 10000)')
    parser.add_argument('--voxel-size', type=float, default=None,
                       help='Voxel size for downsampling (default: auto)')
    parser.add_argument('--no-voxel-mask', action='store_true',
                       help='Disable voxel mask AND logic')
    parser.add_argument('--n-jobs', type=int, default=-1,
                       help='Number of parallel jobs for DBSCAN (-1 for all cores, default: -1)')
    
    args = parser.parse_args()
    
    input_path = Path(args.input)
    if not input_path.exists():
        print(f"Error: File {args.input} not found!")
        sys.exit(1)
    
    cluster_gaussian_splatting_voxel_fast(
        str(input_path), args.output,
        eps=args.eps,
        min_samples=args.min_samples,
        filter_size=args.filter_size,
        voxel_size=args.voxel_size,
        use_voxel_mask=not args.no_voxel_mask,
        n_jobs=args.n_jobs
    )


if __name__ == '__main__':
    main()

