/** Height looked at (metres), distance, turn (radians). */
export type Shot = readonly [number, number, number];
export interface Pose {
  /** Seconds into its idle movements. */
  t?: number;
  blink?: boolean;
  talk?: boolean;
  /** Seconds of waving left. */
  wave?: number;
}
export class Booth {
  constructor();
  readonly lost: boolean;
  take(line: string, canvas: HTMLCanvasElement, shot: Shot, pose?: Pose): void;
  end(): void;
}
