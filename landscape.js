// Paint the header at native pixel resolution.
const c = document.querySelector("canvas").getContext("2d");
const rect = (color, x, y, w = 1, h = 1) => {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
};
let seed = 35;
function random() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
const sky = c.createLinearGradient(0, 0, 0, 57);
["#312765", "#6645a4", "#a668cf", "#ee89af", "#ffb285"].forEach((color, i) =>
  sky.addColorStop(i / 4, color),
);
rect(sky, 0, 0, 300, 74);
for (let i = 0; i < 83; i++) {
  const x = Math.floor(random() * 300),
    y = Math.floor(random() * 35);
  rect("#fff0d6aa", x, y);
  if (i % 16 === 0) {
    rect("#ffeadf", x - 1, y, 3);
    rect("#ffeadf", x, y - 1, 3);
  }
}
for (let i = -14; i <= 14; i++) {
  const w = Math.round(Math.sqrt(210 - i * i));
  if (i > 4 && i % 4 === 0) continue;
  rect(i < 0 ? "#fff2bd" : "#ffcd90", 184 - w, 35 + i, 2 * w);
}
for (let i = 0; i < 42; i++)
  rect(
    "#ffb4ba55",
    Math.floor(random() * 300),
    23 + Math.floor(random() * 20),
    Math.floor(random() * 27),
    1,
  );
function ridge(color, points, trees) {
  for (let x = 0; x < 300; x++) {
    const p = (x * (points.length - 1)) / 300,
      j = Math.floor(p);
    const y = Math.floor(
      points[j] + (points[j + 1] - points[j]) * (p - j) + random() * 2,
    );
    rect(color, x, y, 1, 74 - y);
    if (trees && random() < 0.22) {
      const h =
        Math.floor((0.2 + Math.abs(x - 150) / 150) * random() * trees) + 3;
      for (let k = 0; k < h; k++) {
        const r = Math.floor(k * 0.16 * (1 - (k % 4) * 0.12));
        rect(color, x - r, y - h + k, 2 * r + 1, 2);
      }
    }
  }
}
ridge(
  "#9861ac",
  [38, 29, 38, 45, 34, 44, 36, 48, 55, 46, 38, 44, 31, 40, 36],
  0,
);
ridge(
  "#5a428f",
  [45, 33, 41, 24, 36, 42, 52, 45, 52, 58, 48, 45, 32, 39, 26, 37],
  0,
);
ridge("#382b68", [36, 42, 48, 42, 57, 60, 66, 55, 54, 40, 45], 9);
ridge("#191a32", [46, 53, 61, 66, 65, 73, 76, 68, 66, 54, 49], 34);
