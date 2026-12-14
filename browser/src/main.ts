import { GeoSpatialController } from './three-geospatial-controller';

const controller = new GeoSpatialController();

async function main() {
  controller.rendering.setFPS(5);
  await controller.controls.capture();
  const pos = controller.camera.getPosition();
  console.log(pos);
}

main();