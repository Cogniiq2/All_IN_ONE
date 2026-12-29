/**
 * Where the architectural drawing of Schulstraße 1 was drawn FROM.
 *
 * The drawing is one-point-corrected perspective, so it has a camera: a place
 * on the street, a direction and a focal length. That camera was recovered by
 * fitting the drawing's window corners, eaves and wall edges to a model of the
 * house (mean error 3 px on a 1024 px drawing; the recovered window axes agree
 * with the owners' floor plans to within 0.3 m). Placing the 3D camera here
 * makes the model coincide with the drawing, which is what lets a flat sketch
 * turn into a building without a cut.
 *
 * Units are metres. x runs along the façade from its left edge, y is height
 * above the pavement, z points out of the façade into the street.
 *
 * The principal point is in pixels of the cropped drawing written by
 * scripts/build-flight-media.mjs. Change the crop there and these move with it.
 */
export const DRAWING = {
  width: 1016,
  height: 1040,
  focal: 1872.754,
  cx: 1191.653,
  cy: 962.719,
  position: [38.453648, 1.362765, 27.904206] as const,
  /** Pitch, yaw, roll in radians, applied in YXZ order. */
  rotation: [-0.011969, 0.385318, 0.005604] as const,
};

/** The house, in metres. Bays and window sizes from the fit, checked against the plans. */
export const HOUSE = {
  width: 18.825,
  depth: 8.64,
  /** Left edge of the window pair in each of the four bays. */
  bays: [1.94, 6.46, 10.72, 14.96],
  windowWidth: 1.042,
  windowGap: 0.431,
  /** Clear opening [sill, head] of the first and second upper floor. */
  floors: [
    [7.1, 9.12],
    [11.1, 13.04],
  ],
  cornice: 5.37,
  eave: 14.05,
  roof: 17.5,
  /** Clear opening of the dormers in the roof storey. */
  dormer: [14.55, 16.4],
  dormers: [
    [2.42, 4.8],
    [6.55, 8.93],
    [10.72, 13.13],
    [14.68, 16.98],
  ],
  shops: [
    [5.17, 8.83],
    [9.64, 13.09],
    [13.87, 17.67],
  ],
  door: [1.68, 4.25],
  shop: [0.8, 4.15],
  pilasters: [
    [0, 1.1],
    [5.11, 5.9],
    [9.43, 10.2],
    [13.7, 14.45],
    [17.92, 18.825],
  ],
} as const;

/**
 * Where the camera comes to rest inside each apartment.
 *
 * Apartment II is the "2. Obergeschoss" on the owners' plans, Apartment I the
 * "Dachgeschoss". In both, the living room lies behind the third bay from the
 * left, so that is the bay the flight goes through.
 */
export const ARRIVAL = {
  ii: [12.717, 12.07, -0.62],
  i: [12.52, 15.93, -0.72],
} as const;
