// The town's picture taker, for the dashboard: one WebGL surface that every agent on the page is drawn
// on, then copied to its own canvas (a browser allows only a few WebGL surfaces at a time). The bodies
// are the town's own code (looks/town, copied by scripts/town_body.py), and so are the light and the
// lens. Loaded only when a body is drawn (townDraw.ts), because three.js is large.
import * as THREE from "three";
import { Crew } from "./town/crew.js";
import "./town/looks.js";
import "./town/legends.js";

const SUN = new THREE.Vector3(0.45, 0.75, 0.62).normalize();
const DAY = new THREE.Vector3(1, 1, 1);
/** Bodies kept built; building one is the slow part. */
const KEEP = 24;

function drop(body) {
  for (const mesh of [body.mesh, body.ink]) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  body.mesh.skeleton.dispose();
}

export class Booth {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0, 0);
    this.size = [0, 0];
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(22, 1, 0.1, 40);
    this.bodies = new Map();
  }

  get lost() {
    return this.renderer.getContext().isContextLost();
  }

  body(line) {
    let body = this.bodies.get(line);
    if (body) this.bodies.delete(line);
    else {
      body = new Crew(line);
      if (this.bodies.size >= KEEP) {
        const [oldest, was] = this.bodies.entries().next().value;
        this.bodies.delete(oldest);
        drop(was);
      }
    }
    this.bodies.set(line, body);
    return body;
  }

  /** Draw `line` onto `canvas`. shot: [height looked at, distance, turn]; pose: { t, blink, talk, wave }. */
  take(line, canvas, shot, pose = {}) {
    const { renderer, scene, camera } = this;
    const w = canvas.width;
    const h = canvas.height;
    if (w > this.size[0] || h > this.size[1]) {
      this.size = [Math.max(w, this.size[0]), Math.max(h, this.size[1])];
      renderer.setSize(this.size[0], this.size[1], false);
    }
    const body = this.body(line);
    const [y, distance, turn] = shot;
    body.t = pose.t ?? 1;
    body.wave = pose.wave ?? 0;
    body.update(0.001, 0);
    body.b.eyes.scale.y = pose.blink ? 0.12 : 1;
    // The town's mouths do not open; somebody talking nods along.
    if (pose.talk) body.b.head.rotation.x += 0.05 * Math.sin(body.t * 13);
    body.root.rotation.y = turn;
    scene.add(body.root);
    body.light(SUN, DAY, 0, []);
    camera.aspect = w / h;
    camera.position.set(0, y + 0.04, distance);
    camera.lookAt(0, y, 0);
    camera.updateProjectionMatrix();
    renderer.setViewport(0, 0, w, h);
    renderer.setScissor(0, 0, w, h);
    renderer.setScissorTest(true);
    renderer.clear();
    renderer.render(scene, camera);
    scene.remove(body.root);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(renderer.domElement, 0, this.size[1] - h, w, h, 0, 0, w, h);
  }

  end() {
    for (const body of this.bodies.values()) drop(body);
    this.bodies.clear();
    this.renderer.dispose();
  }
}
