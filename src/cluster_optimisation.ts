import {
    BoundingBox,
    Color,
    Entity,
    Mesh,
    MeshInstance,
    StandardMaterial,
    Vec3,
    createSphere,
} from 'playcanvas';
import { Splat } from './splat';
import { applyKMeansClustering, removeCluster } from './kmeans-clustering';

/**
 * Replaces clusters of splats with simple mesh instances to optimize performance and memory.
 *
 * @param {Splat} splat - The splat object to process.
 * @param {number} nClusters - The number of clusters to identify.
 * @param {number | null} [voxelSize=null] - The voxel size for downsampling before clustering.
 * @param {(progress: number, message: string) => void} [progressCallback] - Optional callback for progress updates.
 */
export async function replaceClustersWithMeshes(
    splat: Splat,
    nClusters: number,
    voxelSize: number | null = null,
    progressCallback?: (progress: number, message: string) => void
): Promise<void> {
    // Step 1: Apply K-Means clustering to identify splat groups.
    // This function will add cluster information to the splat object.
    await applyKMeansClustering(splat, nClusters, voxelSize, 300, 42, progressCallback);

    const splatData = splat.splatData;
    const numPoints = splatData.numSplats;
    const positions = new Float32Array(numPoints * 3);
    const x = splatData.getProp('x') as Float32Array;
    const y = splatData.getProp('y') as Float32Array;
    const z = splatData.getProp('z') as Float32Array;

    for (let i = 0; i < numPoints; i++) {
        positions[i * 3] = x[i];
        positions[i * 3 + 1] = y[i];
        positions[i * 3 + 2] = z[i];
    }

    // The cluster labels are stored on the splat object by applyKMeansClustering
    const clusterLabels = (splat as any).clusterLabels as Uint32Array;
    if (!clusterLabels) {
        console.error("Clustering did not produce labels. Aborting replacement.");
        return;
    }

    // Create a parent entity to hold the new mesh objects
    const meshesParent = new Entity(`${splat.name}-meshes`);
    splat.entity.parent?.addChild(meshesParent);

    // Step 2: Process each cluster
    for (let clusterId = 0; clusterId < nClusters; clusterId++) {
        if (progressCallback) {
            progressCallback(clusterId / nClusters, `Processing cluster ${clusterId + 1}/${nClusters}`);
        }

        const clusterPoints: Vec3[] = [];
        for (let i = 0; i < numPoints; i++) {
            if (clusterLabels[i] === clusterId) {
                clusterPoints.push(new Vec3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]));
            }
        }

        if (clusterPoints.length === 0) {
            continue; // Skip empty clusters
        }

        // Step 3: Calculate the bounding box and center of the cluster
        const aabb = new BoundingBox();

        // The compute function expects a flat array of numbers [x, y, z, x, y, z, ...],
        // so we convert the Vec3[] array to that format.
        const flatClusterPoints: number[] = [];
        for (const p of clusterPoints) {
            flatClusterPoints.push(p.x, p.y, p.z);
        }
        aabb.compute(flatClusterPoints);

        const center = aabb.center;
        const radius = aabb.halfExtents.length();

        // Step 4: Create a representative 3D object (a sphere)
        const material = new StandardMaterial();
        material.diffuse = new Color(Math.random(), Math.random(), Math.random());
        material.update();

        const sphereEntity = new Entity(`cluster_${clusterId}`);
        const sphereMesh = createSphere(splat.scene.graphicsDevice, {
            radius: radius,
            segments: 16 // Lower segments for better performance
        });

        const meshInstance = new MeshInstance(sphereMesh, material);

        sphereEntity.addComponent('render', {
            meshInstances: [meshInstance]
        });

        sphereEntity.setPosition(center);
        meshesParent.addChild(sphereEntity);

        // Step 5: Remove the original splats in this cluster
        removeCluster(splat, clusterId);
    }

    if (progressCallback) {
        progressCallback(1.0, 'Complete!');
    }
}
