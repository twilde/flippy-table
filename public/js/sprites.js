// Canvas 2D retro arcade office-chaos renderer for Flippy Table.
import { WORLD_WIDTH, WORLD_HEIGHT, CEILING_Y, FLOOR_Y, ZONE_SPAN } from './sim.js';

export { WORLD_WIDTH, WORLD_HEIGHT, CEILING_Y, FLOOR_Y };

const ZONES = [
  {
    name: 'MORNING CUBICLE',
    wallTop: [246, 238, 222],
    wallBottom: [232, 219, 198],
    windowSkyTop: [148, 206, 240],
    windowSkyBottom: [235, 244, 248],
    city: [122, 146, 166],
    cubicle: [189, 173, 148],
    cubicleTrim: [120, 148, 142],
    floorTop: [198, 166, 128],
    floorLine: [169, 134, 96],
    ceiling: [82, 76, 86],
    accent: [235, 118, 52],
    nightStars: 0,
  },
  {
    name: 'AFTERNOON CRUNCH',
    wallTop: [245, 220, 196],
    wallBottom: [228, 190, 162],
    windowSkyTop: [235, 162, 108],
    windowSkyBottom: [252, 216, 168],
    city: [146, 106, 108],
    cubicle: [192, 152, 126],
    cubicleTrim: [186, 104, 72],
    floorTop: [184, 140, 104],
    floorLine: [150, 108, 76],
    ceiling: [76, 62, 72],
    accent: [245, 152, 48],
    nightStars: 0.1,
  },
  {
    name: 'OVERTIME SUNSET',
    wallTop: [72, 62, 92],
    wallBottom: [52, 44, 70],
    windowSkyTop: [54, 42, 96],
    windowSkyBottom: [212, 104, 118],
    city: [36, 30, 58],
    cubicle: [94, 80, 112],
    cubicleTrim: [196, 108, 132],
    floorTop: [96, 78, 92],
    floorLine: [74, 58, 72],
    ceiling: [34, 28, 46],
    accent: [255, 178, 76],
    nightStars: 0.65,
  },
  {
    name: 'MIDNIGHT SERVER ROOM',
    wallTop: [26, 32, 52],
    wallBottom: [18, 22, 38],
    windowSkyTop: [10, 16, 34],
    windowSkyBottom: [28, 44, 78],
    city: [14, 22, 42],
    cubicle: [40, 50, 74],
    cubicleTrim: [48, 194, 162],
    floorTop: [44, 54, 74],
    floorLine: [30, 38, 56],
    ceiling: [14, 18, 30],
    accent: [76, 232, 196],
    nightStars: 1,
  },
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpRgb(c1, c2, t) {
  const r = Math.round(lerp(c1[0], c2[0], t));
  const g = Math.round(lerp(c1[1], c2[1], t));
  const b = Math.round(lerp(c1[2], c2[2], t));
  return `rgb(${r}, ${g}, ${b})`;
}

export function getZoneInfo(distanceMeters) {
  const span = ZONE_SPAN;
  const raw = distanceMeters / span;
  const idx = Math.floor(raw) % ZONES.length;
  const nextIdx = (idx + 1) % ZONES.length;
  const frac = raw - Math.floor(raw);
  // Hold zone palette steady for most of the stretch, blend smoothly in the final 22%.
  const blend = frac > 0.78 ? (frac - 0.78) / 0.22 : 0;
  const z1 = ZONES[idx];
  const z2 = ZONES[nextIdx];
  return {
    index: idx,
    name: z1.name,
    wallTop: lerpRgb(z1.wallTop, z2.wallTop, blend),
    wallBottom: lerpRgb(z1.wallBottom, z2.wallBottom, blend),
    windowSkyTop: lerpRgb(z1.windowSkyTop, z2.windowSkyTop, blend),
    windowSkyBottom: lerpRgb(z1.windowSkyBottom, z2.windowSkyBottom, blend),
    city: lerpRgb(z1.city, z2.city, blend),
    cubicle: lerpRgb(z1.cubicle, z2.cubicle, blend),
    cubicleTrim: lerpRgb(z1.cubicleTrim, z2.cubicleTrim, blend),
    floorTop: lerpRgb(z1.floorTop, z2.floorTop, blend),
    floorLine: lerpRgb(z1.floorLine, z2.floorLine, blend),
    ceiling: lerpRgb(z1.ceiling, z2.ceiling, blend),
    accent: lerpRgb(z1.accent, z2.accent, blend),
    nightStars: lerp(z1.nightStars, z2.nightStars, blend),
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawSafetyCone(ctx, x, baseY, scale = 1) {
  ctx.save();
  ctx.translate(x, baseY);
  ctx.scale(scale, scale);

  // Subtle floor shadow
  ctx.fillStyle = 'rgba(20, 14, 24, 0.2)';
  ctx.beginPath();
  ctx.ellipse(0, 1, 13, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Dark rubber base
  ctx.fillStyle = '#252630';
  ctx.strokeStyle = '#15151c';
  ctx.lineWidth = 2;
  roundRectPath(ctx, -12, -4.5, 24, 4.5, 2);
  ctx.fill();
  ctx.stroke();

  // Safety-orange cone body
  ctx.fillStyle = '#ff681a';
  ctx.strokeStyle = '#2b1810';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-9.5, -4);
  ctx.lineTo(-2.6, -26);
  ctx.lineTo(2.6, -26);
  ctx.lineTo(9.5, -4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Reflective white/silver collar stripes
  ctx.fillStyle = '#f4f8ff';
  ctx.beginPath();
  ctx.moveTo(-5.8, -16);
  ctx.lineTo(-4.4, -20.5);
  ctx.lineTo(4.4, -20.5);
  ctx.lineTo(5.8, -16);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-7.8, -9.5);
  ctx.lineTo(-6.7, -13);
  ctx.lineTo(6.7, -13);
  ctx.lineTo(7.8, -9.5);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawHiVizVest(ctx, x, topY, scale = 1) {
  ctx.save();
  ctx.translate(x, topY);
  ctx.scale(scale, scale);

  // ANSI-style two-tone safety-yellow vest with safety-orange + reflective silver stripes
  ctx.fillStyle = '#e2ff32';
  ctx.strokeStyle = '#2a3316';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-11, 0);
  ctx.lineTo(-5, 0);
  ctx.lineTo(0, 8);
  ctx.lineTo(5, 0);
  ctx.lineTo(11, 0);
  ctx.lineTo(14, 9);
  ctx.lineTo(12, 11);
  ctx.lineTo(12, 28);
  ctx.lineTo(-12, 28);
  ctx.lineTo(-12, 11);
  ctx.lineTo(-14, 9);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Center seam line
  ctx.strokeStyle = 'rgba(42, 51, 22, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.lineTo(0, 27);
  ctx.stroke();

  // Safety-orange contrasting backing stripes (vertical shoulders + horizontal waist)
  ctx.fillStyle = '#ff681a';
  ctx.fillRect(-9.5, 1.5, 5, 25);
  ctx.fillRect(4.5, 1.5, 5, 25);
  ctx.fillRect(-11, 13.5, 22, 4.6);
  ctx.fillRect(-11, 20.5, 22, 4.6);

  // Reflective silver-white center stripes inside the safety-orange trim
  ctx.fillStyle = '#f2f7ff';
  ctx.fillRect(-8.1, 1.5, 2.2, 25);
  ctx.fillRect(5.9, 1.5, 2.2, 25);
  ctx.fillRect(-11, 14.8, 22, 2);
  ctx.fillRect(-11, 21.8, 22, 2);

  ctx.restore();
}

export function drawBackground(ctx, scrollX, distanceMeters, time, view = null, isFiendish = false) {
  const palette = getZoneInfo(distanceMeters);
  const vLeft = view ? view.camX : 0;
  const vTop = view ? view.camY : 0;
  const vWidth = view ? view.viewW : WORLD_WIDTH;
  const vHeight = view ? view.viewH : WORLD_HEIGHT;
  const vRight = vLeft + vWidth;
  const vBottom = vTop + vHeight;

  // Extended ceiling area above CEILING_Y (visible on tall portrait screens)
  if (vTop < 0) {
    ctx.fillStyle = palette.ceiling;
    ctx.fillRect(vLeft - 40, vTop - 40, vWidth + 80, -vTop + 44);
  }

  // Wall gradient
  const wallGrad = ctx.createLinearGradient(0, CEILING_Y, 0, FLOOR_Y);
  wallGrad.addColorStop(0, palette.wallTop);
  wallGrad.addColorStop(1, palette.wallBottom);
  ctx.fillStyle = wallGrad;
  ctx.fillRect(vLeft - 40, CEILING_Y, vWidth + 80, FLOOR_Y - CEILING_Y);

  // Subtle horizontal altitude guide lines on the wall
  ctx.save();
  ctx.strokeStyle = palette.nightStars > 0.4 ? 'rgba(255,255,255,0.05)' : 'rgba(60,44,30,0.06)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 10]);
  for (let y = FLOOR_Y - 90; y > CEILING_Y + 40; y -= 90) {
    ctx.beginPath();
    ctx.moveTo(vLeft - 20, y);
    ctx.lineTo(vRight + 20, y);
    ctx.stroke();
  }
  ctx.restore();

  // Parallax office windows (slow layer)
  const winSpacing = 340;
  const winOffset = -((scrollX * 0.16) % winSpacing);
  const winStart = Math.floor((vLeft - winSpacing - winOffset) / winSpacing) * winSpacing + winOffset;
  for (let wx = winStart; wx < vRight + winSpacing; wx += winSpacing) {
    const winX = Math.round(wx + 50);
    const winY = 86;
    const winW = 210;
    const winH = 152;

    // Sky inside window
    const skyGrad = ctx.createLinearGradient(0, winY, 0, winY + winH);
    skyGrad.addColorStop(0, palette.windowSkyTop);
    skyGrad.addColorStop(1, palette.windowSkyBottom);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(winX, winY, winW, winH);

    // Clip to window pane for skyline + stars/clouds
    ctx.save();
    ctx.beginPath();
    ctx.rect(winX, winY, winW, winH);
    ctx.clip();

    if (palette.nightStars > 0.08) {
      ctx.fillStyle = `rgba(255, 250, 224, ${palette.nightStars * 0.85})`;
      for (let s = 0; s < 10; s++) {
        const sx = winX + ((s * 47 + 19) % (winW - 16)) + 8;
        const sy = winY + ((s * 29 + 11) % 62) + 8;
        const twinkle = 0.65 + 0.35 * Math.sin(time * 3 + s * 1.7);
        ctx.globalAlpha = palette.nightStars * twinkle;
        ctx.fillRect(sx, sy, 2.5, 2.5);
      }
      ctx.globalAlpha = 1;
    } else {
      // Soft retro cloud bands
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      const cx = winX + ((scrollX * 0.04) % (winW + 80));
      roundRectPath(ctx, winX + winW - (cx - winX), winY + 26, 56, 16, 8);
      ctx.fill();
      roundRectPath(ctx, winX + 26, winY + 50, 42, 12, 6);
      ctx.fill();
    }

    // Distant skyline
    ctx.fillStyle = palette.city;
    const buildings = [
      [8, 62, 30],
      [42, 82, 26],
      [72, 48, 34],
      [110, 94, 30],
      [144, 68, 28],
      [176, 56, 30],
    ];
    for (const [bx, bh, bw] of buildings) {
      ctx.fillRect(winX + bx, winY + winH - bh, bw, bh);
      if (palette.nightStars > 0.35) {
        ctx.fillStyle = `rgba(255, 226, 132, ${palette.nightStars * 0.7})`;
        for (let wy = winY + winH - bh + 8; wy < winY + winH - 12; wy += 12) {
          ctx.fillRect(winX + bx + 6, wy, 5, 6);
          ctx.fillRect(winX + bx + bw - 11, wy, 5, 6);
        }
        ctx.fillStyle = palette.city;
      }
    }
    ctx.restore();

    // Window frame & mullions
    ctx.strokeStyle = palette.cubicleTrim;
    ctx.lineWidth = 5;
    ctx.strokeRect(winX, winY, winW, winH);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(winX + winW / 2, winY);
    ctx.lineTo(winX + winW / 2, winY + winH);
    ctx.moveTo(winX, winY + winH * 0.56);
    ctx.lineTo(winX + winW, winY + winH * 0.56);
    ctx.stroke();

    // Subtle diagonal glass highlight
    ctx.fillStyle = 'rgba(255,255,255,0.11)';
    ctx.beginPath();
    ctx.moveTo(winX + 18, winY);
    ctx.lineTo(winX + 52, winY);
    ctx.lineTo(winX + 12, winY + winH);
    ctx.lineTo(winX, winY + winH);
    ctx.closePath();
    ctx.fill();
  }

  // Midground office partitions, posters & server racks (medium parallax)
  const midSpacing = 440;
  const midOffset = -((scrollX * 0.42) % midSpacing);
  const posters = ['FLIP!', '404', 'SHIP IT'];
  let posterIdx = Math.floor((scrollX * 0.42) / midSpacing);

  for (let mx = midOffset - midSpacing; mx < WORLD_WIDTH + midSpacing; mx += midSpacing) {
    const baseX = Math.round(mx);
    const midIndex = posterIdx;
    const label = posters[((midIndex % 3) + 3) % 3];
    const easterSlot = ((midIndex % 7) + 7) % 7;
    posterIdx++;

    // Motivational poster on wall
    ctx.fillStyle = palette.nightStars > 0.5 ? '#262f48' : '#fffaf0';
    ctx.strokeStyle = palette.cubicleTrim;
    ctx.lineWidth = 3;
    ctx.fillRect(baseX + 275, 118, 72, 86);
    ctx.strokeRect(baseX + 275, 118, 72, 86);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(baseX + 285, 130, 52, 34);
    ctx.fillStyle = palette.nightStars > 0.5 ? '#e6f4f1' : '#3a2d28';
    ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, baseX + 311, 184);

    // Low cubicle wall / server rack silhouette behind play lane
    if (palette.nightStars > 0.72) {
      // Server rack with blinking LEDs
      ctx.fillStyle = '#1b2338';
      ctx.strokeStyle = '#334668';
      ctx.lineWidth = 2;
      ctx.fillRect(baseX + 60, FLOOR_Y - 178, 86, 178);
      ctx.strokeRect(baseX + 60, FLOOR_Y - 178, 86, 178);
      for (let row = 0; row < 7; row++) {
        const ry = FLOOR_Y - 164 + row * 22;
        ctx.fillStyle = '#111829';
        ctx.fillRect(baseX + 70, ry, 66, 13);
        const blink = Math.sin(time * 5 + row * 1.9 + midIndex * 2.3) > 0;
        ctx.fillStyle = blink ? '#4ce8c4' : '#ffcf56';
        ctx.fillRect(baseX + 75, ry + 4, 5, 5);
        ctx.fillStyle = '#ff6b6b';
        ctx.fillRect(baseX + 85, ry + 4, 5, 5);
      }
      if (easterSlot === 2) {
        drawHiVizVest(ctx, baseX + 144, FLOOR_Y - 146, 0.92);
      } else if (easterSlot === 5) {
        drawSafetyCone(ctx, baseX + 170, FLOOR_Y, 0.95);
      }
    } else {
      // Cubicle divider + desk silhouette
      ctx.fillStyle = palette.cubicle;
      ctx.fillRect(baseX + 32, FLOOR_Y - 122, 168, 122);
      ctx.fillStyle = palette.cubicleTrim;
      ctx.fillRect(baseX + 32, FLOOR_Y - 126, 168, 8);
      ctx.fillRect(baseX + 32, FLOOR_Y - 126, 8, 126);
      ctx.fillRect(baseX + 192, FLOOR_Y - 126, 8, 126);
      // Small monitor silhouette on background desk
      ctx.fillStyle = palette.ceiling;
      ctx.fillRect(baseX + 92, FLOOR_Y - 102, 42, 28);
      ctx.fillRect(baseX + 109, FLOOR_Y - 74, 8, 10);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(baseX + 96, FLOOR_Y - 98, 34, 20);
      // Uncommon high-viz vest draped on cubicle corner or safety cone nearby
      if (easterSlot === 2) {
        drawHiVizVest(ctx, baseX + 188, FLOOR_Y - 126, 1.0);
      } else if (easterSlot === 5) {
        drawSafetyCone(ctx, baseX + 224, FLOOR_Y, 0.95);
      }
    }
  }

  // Ceiling bar (crimson hazard stripes in Fiendishly Hard to telegraph lethal ceiling!)
  ctx.fillStyle = palette.ceiling;
  ctx.fillRect(vLeft - 40, 0, vWidth + 80, CEILING_Y);
  if (isFiendish) {
    ctx.fillStyle = '#ff4757';
    ctx.fillRect(vLeft - 40, CEILING_Y - 6, vWidth + 80, 6);
    const stripeW = 28;
    const stripeOff = -((scrollX * 1.0) % stripeW);
    ctx.fillStyle = '#24141c';
    for (let sx = stripeOff - stripeW; sx < vRight + stripeW; sx += stripeW) {
      ctx.beginPath();
      ctx.moveTo(sx, CEILING_Y - 6);
      ctx.lineTo(sx + 12, CEILING_Y - 6);
      ctx.lineTo(sx + 6, CEILING_Y);
      ctx.lineTo(sx - 6, CEILING_Y);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    ctx.fillStyle = palette.accent;
    ctx.fillRect(vLeft - 40, CEILING_Y - 4, vWidth + 80, 4);
  }

  // Subtle ceiling vents
  const ventSpacing = 220;
  const ventOffset = -((scrollX * 0.75) % ventSpacing);
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  for (let vx = ventOffset - ventSpacing; vx < vRight + ventSpacing; vx += ventSpacing) {
    ctx.fillRect(Math.round(vx), 12, 44, 12);
  }

  // Floor surface (extends smoothly downward on tall portrait viewports)
  const floorBottom = Math.max(WORLD_HEIGHT, vBottom + 40);
  ctx.fillStyle = palette.floorTop;
  ctx.fillRect(vLeft - 40, FLOOR_Y, vWidth + 80, floorBottom - FLOOR_Y);

  // Baseboard trim
  ctx.fillStyle = palette.ceiling;
  ctx.fillRect(vLeft - 40, FLOOR_Y - 6, vWidth + 80, 7);

  // Scrolling floor tiles (1:1 speed)
  const tileW = 64;
  const tileOffset = -(scrollX % tileW);
  ctx.strokeStyle = palette.floorLine;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let fy = FLOOR_Y + 26; fy < floorBottom; fy += 34) {
    ctx.moveTo(vLeft - 40, fy);
    ctx.lineTo(vRight + 40, fy);
  }
  const tileSpanY = floorBottom - FLOOR_Y;
  const tileSlantX = (tileSpanY / (WORLD_HEIGHT - FLOOR_Y)) * 18;
  for (let tx = tileOffset - tileW; tx < vRight + tileW * 2; tx += tileW) {
    ctx.moveTo(tx, FLOOR_Y + 1);
    ctx.lineTo(tx - tileSlantX, floorBottom);
  }
  ctx.stroke();
}

// Retro (╯°□°)╯︵ mascot that launches the table at the start of each run!
export function drawFlipperMascot(ctx, x, y, launchProgress) {
  if (x < -120) return;

  ctx.save();
  ctx.translate(x, y);

  // Slight dramatic lean back when heaving the table!
  const heave = Math.min(1, launchProgress);
  const lean = -0.18 * heave;
  ctx.rotate(lean);

  // Shadow on floor
  ctx.fillStyle = 'rgba(24, 18, 28, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 2, 24, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Legs
  ctx.strokeStyle = '#241e2c';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-6, -24);
  ctx.lineTo(-14, 0);
  ctx.moveTo(6, -24);
  ctx.lineTo(15, 0);
  ctx.stroke();

  // Torso (office shirt + tie)
  ctx.fillStyle = '#f5f2eb';
  ctx.strokeStyle = '#241e2c';
  ctx.lineWidth = 3;
  roundRectPath(ctx, -14, -56, 28, 34, 7);
  ctx.fill();
  ctx.stroke();

  // Red tie flying up slightly on heave
  ctx.fillStyle = '#e04848';
  ctx.beginPath();
  ctx.moveTo(0, -54);
  ctx.lineTo(5, -42);
  ctx.lineTo(1 + heave * 5, -30);
  ctx.lineTo(-4, -42);
  ctx.closePath();
  ctx.fill();

  // Head
  ctx.fillStyle = '#ffdfba';
  ctx.strokeStyle = '#241e2c';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, -72, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Expressive (°□°) face!
  ctx.fillStyle = '#241e2c';
  ctx.beginPath();
  ctx.arc(-5, -75, 2.3, 0, Math.PI * 2);
  ctx.arc(6, -75, 2.3, 0, Math.PI * 2);
  ctx.fill();
  // Open mouth □ when flipping, determined line at rest
  if (heave > 0.05) {
    ctx.strokeStyle = '#241e2c';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(-3, -69, 8, 7);
  } else {
    ctx.fillRect(-3, -67, 8, 2.5);
  }

  // Arms swinging upward into (╯°□°)╯ pose
  const armAngle = lerp(0.25, -1.1, heave);
  ctx.strokeStyle = '#241e2c';
  ctx.lineWidth = 5.5;
  ctx.beginPath();
  // Back arm
  ctx.moveTo(-10, -48);
  ctx.lineTo(-10 + Math.cos(armAngle - 0.3) * 26, -48 + Math.sin(armAngle - 0.3) * 26);
  // Front arm
  ctx.moveTo(11, -48);
  ctx.lineTo(11 + Math.cos(armAngle) * 28, -48 + Math.sin(armAngle) * 28);
  ctx.stroke();

  // Motion arcs when flipping
  if (heave > 0.2) {
    ctx.strokeStyle = '#ffcf56';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(28, -68, 16, -2.2, -0.5);
    ctx.stroke();
  }

  ctx.restore();
}

export function drawTable(ctx, table, time) {
  // Floor drop shadow scales with altitude
  const heightAboveFloor = Math.max(0, FLOOR_Y - table.y);
  const shadowScale = Math.max(0.25, 1 - heightAboveFloor / 440);
  ctx.save();
  ctx.fillStyle = `rgba(20, 14, 24, ${0.26 * shadowScale})`;
  ctx.beginPath();
  ctx.ellipse(table.x, FLOOR_Y + 2, 32 * shadowScale, 6 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Motion trail when flipping fast or on a chain
  if (table.trail && table.trail.length > 1) {
    for (let i = 0; i < table.trail.length; i++) {
      const pt = table.trail[i];
      const alpha = ((i + 1) / table.trail.length) * (table.chain >= 3 ? 0.34 : 0.16);
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(pt.angle);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = table.chain >= 5 ? '#ff9f43' : table.chain >= 3 ? '#ffcf56' : '#e6a15c';
      roundRectPath(ctx, -28, -8, 56, 12, 4);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.save();
  ctx.translate(table.x, table.y);

  // Chain heat aura
  if (table.chain >= 3 && !table.crashed) {
    const pulse = 1 + Math.sin(time * 16) * 0.08;
    const auraRadius = (36 + Math.min(table.chain, 10) * 2.2) * pulse;
    const grad = ctx.createRadialGradient(0, 0, 8, 0, 0, auraRadius);
    const hot = table.chain >= 6;
    grad.addColorStop(0, hot ? 'rgba(255, 118, 64, 0.36)' : 'rgba(255, 207, 86, 0.32)');
    grad.addColorStop(1, 'rgba(255, 207, 86, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, auraRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.rotate(table.angle);
  ctx.scale(table.scaleX, table.scaleY);

  // Table dimensions: 64 wide, 34 tall (origin near center of mass)
  // Legs (pointing downward in upright orientation, flip upside-down as it spins!)
  ctx.fillStyle = '#9c5627';
  ctx.strokeStyle = '#3d1f0d';
  ctx.lineWidth = 2.6;

  // Back inner legs (slightly darker for 3D depth)
  roundRectPath(ctx, -21, -2, 6, 17, 2);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 15, -2, 6, 17, 2);
  ctx.fill();
  ctx.stroke();

  // Front outer legs
  ctx.fillStyle = '#bd6c33';
  roundRectPath(ctx, -27, -2, 7.5, 21, 2);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, 19.5, -2, 7.5, 21, 2);
  ctx.fill();
  ctx.stroke();

  // Apron bar under tabletop
  ctx.fillStyle = '#a35b2a';
  ctx.fillRect(-23, -3, 46, 6);
  ctx.strokeRect(-23, -3, 46, 6);

  // Tabletop
  ctx.fillStyle = '#e0914f';
  roundRectPath(ctx, -33, -14, 66, 13, 4);
  ctx.fill();
  ctx.stroke();

  // Top highlight & woodgrain
  ctx.fillStyle = '#f5b87e';
  roundRectPath(ctx, -30, -12, 60, 4, 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(92, 46, 18, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-22, -6);
  ctx.lineTo(-4, -6);
  ctx.moveTo(6, -6);
  ctx.lineTo(24, -6);
  ctx.stroke();

  // Cute comic speed swoosh when spinning fast
  if (Math.abs(table.angularVel) > 6 && !table.crashed) {
    ctx.strokeStyle = 'rgba(255, 240, 190, 0.72)';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 38, -2.5, -1.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 38, 0.7, 1.45);
    ctx.stroke();
  }

  // Charred scorch marks when crashed & burning
  if (table.crashed) {
    ctx.fillStyle = 'rgba(28, 16, 12, 0.42)';
    roundRectPath(ctx, -31, -13, 62, 11, 3);
    ctx.fill();
  }

  ctx.restore();

  // Post-crash table fire (always licks upward in world space!)
  if (table.crashed) {
    drawTableFire(ctx, table.x, table.y, time);
  }
}

function drawFlameTongue(ctx, x, baseY, width, height, sway, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - width * 0.5, baseY);
  ctx.quadraticCurveTo(x - width * 0.65, baseY - height * 0.45, x + sway, baseY - height);
  ctx.quadraticCurveTo(x + width * 0.65, baseY - height * 0.45, x + width * 0.5, baseY);
  ctx.closePath();
  ctx.fill();
}

function drawTableFire(ctx, x, y, time) {
  ctx.save();
  const baseY = y + 4;
  const pulse = 1 + Math.sin(time * 22) * 0.08;

  // Warm flickering firelight glow
  const glow = ctx.createRadialGradient(x, baseY - 18, 6, x, baseY - 18, 66 * pulse);
  glow.addColorStop(0, 'rgba(255, 130, 36, 0.52)');
  glow.addColorStop(0.55, 'rgba(255, 72, 24, 0.22)');
  glow.addColorStop(1, 'rgba(255, 72, 24, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, baseY - 18, 66 * pulse, 0, Math.PI * 2);
  ctx.fill();

  // Outer red-orange tongues
  const outerFlames = [
    [-22, 20, 36, 1.1],
    [-8, 26, 52, 0.4],
    [8, 25, 48, 2.2],
    [22, 19, 34, 3.5],
  ];
  for (const [ox, w, h, phase] of outerFlames) {
    const flickerH = h * (0.86 + 0.2 * Math.sin(time * 17 + phase));
    const sway = Math.sin(time * 12 + phase * 1.3) * 6;
    drawFlameTongue(ctx, x + ox, baseY, w, flickerH, sway, '#ff4d1a');
  }

  // Mid bright amber flames
  const midFlames = [
    [-16, 15, 27, 1.8],
    [0, 21, 41, 0.7],
    [15, 15, 29, 2.9],
  ];
  for (const [ox, w, h, phase] of midFlames) {
    const flickerH = h * (0.85 + 0.22 * Math.sin(time * 21 + phase));
    const sway = Math.sin(time * 15 + phase) * 4.5;
    drawFlameTongue(ctx, x + ox, baseY + 1, w, flickerH, sway, '#ffa62b');
  }

  // Hot cream-yellow inner core
  const coreH = 24 * (0.88 + 0.18 * Math.sin(time * 26));
  const coreSway = Math.sin(time * 18) * 2.5;
  drawFlameTongue(ctx, x - 6, baseY + 2, 11, coreH * 0.82, coreSway, '#fff2a6');
  drawFlameTongue(ctx, x + 5, baseY + 2, 12, coreH, -coreSway, '#fff6bd');

  ctx.restore();
}

export function drawObstacle(ctx, obs, time, view = null) {
  ctx.save();

  if (obs.type === 'gate') {
    const { x, w, gapTop, gapBottom, style, flash, moveVy } = obs;
    const isMoving = Boolean(moveVy);
    const capPad = 5;
    const capH = 18;

    // Subtle golden clear flash inside the gap when scored
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 223, 107, ${flash * 0.28})`;
      ctx.fillRect(x + 4, gapTop, w - 8, gapBottom - gapTop);
    }

    // Subtle vertical piston rail behind oscillating Fiendish columns
    if (isMoving) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 71, 87, 0.24)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(x + w / 2, CEILING_Y);
      ctx.lineTo(x + w / 2, FLOOR_Y);
      ctx.stroke();
      ctx.restore();
    }

    // --- TOP COLUMN: Hanging office HVAC duct + fluorescent light cap ---
    const topH = gapTop - CEILING_Y;
    if (topH > 2) {
      // Main shaft
      ctx.fillStyle = '#5a6675';
      ctx.strokeStyle = '#222832';
      ctx.lineWidth = 3;
      ctx.fillRect(x + 2, CEILING_Y, w - 4, Math.max(0, topH - capH + 2));
      ctx.strokeRect(x + 2, CEILING_Y, w - 4, Math.max(0, topH - capH + 2));

      // Metallic vertical highlight & rib seams
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(x + 8, CEILING_Y, 10, Math.max(0, topH - capH));
      ctx.strokeStyle = 'rgba(24, 30, 40, 0.32)';
      ctx.lineWidth = 2;
      for (let sy = CEILING_Y + 34; sy < gapTop - capH - 6; sy += 34) {
        ctx.beginPath();
        ctx.moveTo(x + 4, sy);
        ctx.lineTo(x + w - 4, sy);
        ctx.stroke();
      }

      // Flanged fluorescent cap at gapTop
      const capY = Math.max(CEILING_Y, gapTop - capH);
      ctx.fillStyle = '#c8d2dc';
      ctx.strokeStyle = '#222832';
      ctx.lineWidth = 3;
      roundRectPath(ctx, x - capPad, capY, w + capPad * 2, capH, 4);
      ctx.fill();
      ctx.stroke();

      // Caution amber strips (or blinking crimson beacons on moving Fiendish gates) + glowing tube
      const movingPulse = Math.sin(time * 14) > 0;
      ctx.fillStyle = isMoving ? (movingPulse ? '#ff3b4e' : '#ff9f43') : '#eb8d34';
      ctx.fillRect(x - capPad + 6, capY + 4, 10, 5);
      ctx.fillRect(x + w + capPad - 16, capY + 4, 10, 5);
      ctx.fillStyle = isMoving ? '#ffd6d6' : '#fff9d6';
      ctx.fillRect(x + 4, gapTop - 5, w - 8, 4);
    }

    // --- BOTTOM COLUMN: Stacked office towers (cabinets / banker boxes / retro hardware) ---
    const botH = FLOOR_Y - gapBottom;
    if (botH > 2) {
      // Floor shadow
      ctx.fillStyle = 'rgba(20, 14, 24, 0.22)';
      ctx.beginPath();
      ctx.ellipse(x + w / 2, FLOOR_Y + 2, w * 0.6, 6, 0, 0, Math.PI * 2);
      ctx.fill();

      const bodyY = gapBottom + capH - 2;
      const bodyH = Math.max(0, FLOOR_Y - bodyY);

      if (style === 1) {
        // Stacked kraft cardboard archive boxes
        ctx.fillStyle = '#c99762';
        ctx.strokeStyle = '#3d2816';
        ctx.lineWidth = 3;
        ctx.fillRect(x + 2, bodyY, w - 4, bodyH);
        ctx.strokeRect(x + 2, bodyY, w - 4, bodyH);

        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(x + 7, bodyY + 2, 10, Math.max(0, bodyH - 4));

        const boxH = 44;
        for (let by = bodyY; by < FLOOR_Y - 14; by += boxH) {
          const hCur = Math.min(boxH, FLOOR_Y - by);
          ctx.strokeStyle = '#4a311c';
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 3, by, w - 6, hCur);
          if (hCur >= 28) {
            // Hand-hold slot + white label
            ctx.fillStyle = '#5a3d24';
            roundRectPath(ctx, x + w / 2 - 12, by + 9, 24, 6, 3);
            ctx.fill();
            ctx.fillStyle = '#faf3e4';
            ctx.fillRect(x + w / 2 - 15, by + 20, 30, 12);
          }
        }

        // Top box lid cap
        ctx.fillStyle = '#d9a973';
        ctx.strokeStyle = '#3d2816';
        ctx.lineWidth = 3;
        roundRectPath(ctx, x - capPad, gapBottom, w + capPad * 2, capH, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f2e4c9';
        ctx.fillRect(x + w / 2 - 14, gapBottom + 4, 28, 8);
      } else if (style === 2) {
        // Retro beige office printer / server stack
        ctx.fillStyle = '#cfc6b4';
        ctx.strokeStyle = '#2d2824';
        ctx.lineWidth = 3;
        ctx.fillRect(x + 2, bodyY, w - 4, bodyH);
        ctx.strokeRect(x + 2, bodyY, w - 4, bodyH);

        const unitH = 38;
        let row = 0;
        for (let uy = bodyY + 4; uy < FLOOR_Y - 16; uy += unitH) {
          const hCur = Math.min(unitH - 6, FLOOR_Y - uy - 4);
          ctx.fillStyle = '#e0d8c8';
          ctx.strokeStyle = '#3c3630';
          ctx.lineWidth = 2;
          ctx.fillRect(x + 7, uy, w - 14, hCur);
          ctx.strokeRect(x + 7, uy, w - 14, hCur);
          if (hCur >= 18) {
            // Drive bay slot + blinking LED
            ctx.fillStyle = '#3c4944';
            ctx.fillRect(x + 12, uy + 7, w - 34, 7);
            const gatePhase = Math.round(gapBottom) * 0.13 + Math.round(gapTop) * 0.07;
            ctx.fillStyle = Math.sin(time * 5 + row * 1.7 + gatePhase) > 0 ? '#4ce8c4' : '#ff9f1c';
            ctx.fillRect(x + w - 18, uy + 8, 5, 5);
          }
          row++;
        }

        // Top cap lip
        ctx.fillStyle = '#dfd6c5';
        ctx.strokeStyle = '#2d2824';
        ctx.lineWidth = 3;
        roundRectPath(ctx, x - capPad, gapBottom, w + capPad * 2, capH, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ff6b6b';
        ctx.fillRect(x + w - 14, gapBottom + 6, 8, 5);
      } else {
        // Stacked steel filing cabinet tower
        ctx.fillStyle = '#586e7f';
        ctx.strokeStyle = '#202832';
        ctx.lineWidth = 3;
        ctx.fillRect(x + 2, bodyY, w - 4, bodyH);
        ctx.strokeRect(x + 2, bodyY, w - 4, bodyH);

        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(x + 7, bodyY + 2, 10, Math.max(0, bodyH - 4));

        const drawerH = 40;
        for (let dy = bodyY + 5; dy < FLOOR_Y - 14; dy += drawerH) {
          const hCur = Math.min(drawerH - 6, FLOOR_Y - dy - 4);
          ctx.fillStyle = '#6f879a';
          ctx.strokeStyle = '#26303c';
          ctx.lineWidth = 2;
          ctx.fillRect(x + 8, dy, w - 16, hCur);
          ctx.strokeRect(x + 8, dy, w - 16, hCur);
          if (hCur >= 22) {
            ctx.fillStyle = '#f2ede4';
            ctx.fillRect(x + w / 2 - 10, dy + 6, 20, 7);
            ctx.fillStyle = '#d4dde4';
            ctx.fillRect(x + w / 2 - 13, dy + hCur - 9, 26, 4);
          }
        }

        // Wide top desktop cap at gapBottom
        ctx.fillStyle = '#7590a3';
        ctx.strokeStyle = '#202832';
        ctx.lineWidth = 3;
        roundRectPath(ctx, x - capPad, gapBottom, w + capPad * 2, capH, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(x - capPad + 4, gapBottom + 3, w + capPad * 2 - 8, 4);

        // Rare high-viz vest draped on the cabinet side (below cap so gap edge stays crisp)
        if (Math.round(gapBottom) % 8 === 3 && bodyH > 52) {
          drawHiVizVest(ctx, x + 16, bodyY + 10, 0.92);
        }
      }

      // Blinking hydraulic indicator on bottom cap of moving Fiendish gates
      if (isMoving) {
        const pulse = Math.sin(time * 14) > 0;
        ctx.fillStyle = pulse ? '#ff3b4e' : '#ff9f43';
        ctx.fillRect(x - capPad + 6, gapBottom + 5, 10, 5);
        ctx.fillRect(x + w + capPad - 16, gapBottom + 5, 10, 5);
      }

      // Rare safety cone standing at the base of the column
      if (Math.round(gapBottom) % 7 === 0) {
        drawSafetyCone(ctx, x - 14, FLOOR_Y, 0.95);
      }
    }
  } else if (obs.type === 'cabinet') {
    const { x, y, w, h } = obs;
    // Shadow
    ctx.fillStyle = 'rgba(20, 14, 24, 0.22)';
    ctx.beginPath();
    ctx.ellipse(x + w / 2, FLOOR_Y + 2, w * 0.56, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Steel cabinet body
    ctx.fillStyle = '#607484';
    ctx.strokeStyle = '#242c36';
    ctx.lineWidth = 3;
    roundRectPath(ctx, x, y, w, h, 5);
    ctx.fill();
    ctx.stroke();

    // Side highlight
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(x + 4, y + 4, 8, h - 8);

    // Drawers
    const drawers = Math.max(2, Math.floor(h / 36));
    const drawerH = (h - 14) / drawers;
    for (let i = 0; i < drawers; i++) {
      const dy = y + 7 + i * drawerH;
      ctx.fillStyle = '#758b9c';
      ctx.strokeStyle = '#2d3742';
      ctx.lineWidth = 2;
      ctx.fillRect(x + 6, dy + 2, w - 12, drawerH - 6);
      ctx.strokeRect(x + 6, dy + 2, w - 12, drawerH - 6);
      // Label card + metal handle
      ctx.fillStyle = '#f2ede4';
      ctx.fillRect(x + w / 2 - 9, dy + 7, 18, 7);
      ctx.fillStyle = '#d4dde4';
      ctx.fillRect(x + w / 2 - 12, dy + drawerH - 13, 24, 4);
    }

    // Collectible rare safety cone perched on top, or stray manila folder
    if (obs.hasCone) {
      if (!obs.coneCollected) {
        const pulse = 1 + Math.sin(time * 8) * 0.1;
        const glow = ctx.createRadialGradient(
          x + w / 2,
          y - 12,
          3,
          x + w / 2,
          y - 12,
          24 * pulse
        );
        glow.addColorStop(0, 'rgba(255, 168, 56, 0.5)');
        glow.addColorStop(1, 'rgba(255, 168, 56, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(x + w / 2, y - 12, 24 * pulse, 0, Math.PI * 2);
        ctx.fill();
        drawSafetyCone(ctx, x + w / 2, y, 0.88);
      }
    } else {
      ctx.fillStyle = '#f0c66c';
      ctx.strokeStyle = '#3c2e16';
      ctx.lineWidth = 2;
      ctx.fillRect(x + 6, y - 9, w - 14, 9);
      ctx.strokeRect(x + 6, y - 9, w - 14, 9);
    }
  } else if (obs.type === 'chair') {
    const { x, y, w, h } = obs;
    const wobble = Math.sin(time * 9 + obs.phase) * 0.05;
    ctx.translate(x + w / 2, y + h);
    ctx.rotate(wobble);

    // Caster base
    ctx.strokeStyle = '#262430';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(0, -4);
    ctx.moveTo(-18, -5);
    ctx.lineTo(18, -5);
    ctx.stroke();

    // Wheels
    ctx.fillStyle = '#1c1a24';
    ctx.beginPath();
    ctx.arc(-16, -3, 4.5, 0, Math.PI * 2);
    ctx.arc(0, -3, 4.5, 0, Math.PI * 2);
    ctx.arc(16, -3, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Seat cushion
    ctx.fillStyle = '#39557a';
    ctx.strokeStyle = '#1d2838';
    ctx.lineWidth = 2.8;
    roundRectPath(ctx, -20, -28, 40, 12, 5);
    ctx.fill();
    ctx.stroke();

    // Backrest facing right (rolling left)
    roundRectPath(ctx, 8, -h + 4, 13, h - 30, 6);
    ctx.fill();
    ctx.stroke();

    // Rare two-tone safety-yellow + safety-orange vest draped over the chair backrest
    if (Math.floor(obs.phase * 10) % 5 === 0) {
      ctx.fillStyle = '#e2ff32';
      ctx.strokeStyle = '#2a3316';
      ctx.lineWidth = 2;
      roundRectPath(ctx, 6.5, -h + 5, 16, Math.min(28, h - 34), 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff681a';
      ctx.fillRect(8, -h + 12, 13, 4.5);
      ctx.fillRect(8, -h + 20, 13, 4.5);
      ctx.fillStyle = '#f2f7ff';
      ctx.fillRect(8, -h + 13.3, 13, 1.9);
      ctx.fillRect(8, -h + 21.3, 13, 1.9);
    }

    // Armrest
    ctx.strokeStyle = '#242430';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-12, -28);
    ctx.lineTo(-12, -40);
    ctx.lineTo(8, -40);
    ctx.stroke();
  } else if (obs.type === 'lamp') {
    const { x, y, w, h } = obs;
    const sway = Math.sin(time * 2.6 + obs.phase) * 3;

    // Suspension cables from ceiling
    ctx.strokeStyle = '#2d2a38';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + 14, CEILING_Y);
    ctx.lineTo(x + 14 + sway, y + h - 22);
    ctx.moveTo(x + w - 14, CEILING_Y);
    ctx.lineTo(x + w - 14 + sway, y + h - 22);
    ctx.stroke();

    // Light cone glow underneath
    const glow = ctx.createLinearGradient(0, y + h - 6, 0, y + h + 46);
    glow.addColorStop(0, 'rgba(255, 245, 190, 0.34)');
    glow.addColorStop(1, 'rgba(255, 245, 190, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.moveTo(x + 6 + sway, y + h - 4);
    ctx.lineTo(x + w - 6 + sway, y + h - 4);
    ctx.lineTo(x + w + 20 + sway, y + h + 46);
    ctx.lineTo(x - 20 + sway, y + h + 46);
    ctx.closePath();
    ctx.fill();

    // Fluorescent fixture housing
    ctx.fillStyle = '#d9dfe6';
    ctx.strokeStyle = '#2a303a';
    ctx.lineWidth = 2.8;
    roundRectPath(ctx, x + sway, y + h - 24, w, 20, 5);
    ctx.fill();
    ctx.stroke();

    // Glowing tube
    ctx.fillStyle = '#fff9d6';
    roundRectPath(ctx, x + 7 + sway, y + h - 10, w - 14, 7, 3);
    ctx.fill();

    // Caution amber stripes on housing
    ctx.fillStyle = '#eb8d34';
    ctx.fillRect(x + 8 + sway, y + h - 21, 10, 6);
    ctx.fillRect(x + w - 18 + sway, y + h - 21, 10, 6);
  } else if (obs.type === 'laser') {
    // Two floating retro printers projecting a "PC LOAD LETTER" laser beam!
    const { x1, y1, x2, y2 } = obs;

    // Outer glow beam
    const flicker = 0.8 + 0.2 * Math.sin(time * 38 + obs.phase);
    ctx.strokeStyle = `rgba(255, 72, 72, ${0.38 * flicker})`;
    ctx.lineWidth = 18;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Core beam
    ctx.strokeStyle = `rgba(255, 110, 64, ${0.95 * flicker})`;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = '#fff4d6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Endpoint retro printers
    for (const [px, py] of [
      [x1, y1],
      [x2, y2],
    ]) {
      ctx.fillStyle = '#ded5c3';
      ctx.strokeStyle = '#2d2824';
      ctx.lineWidth = 2.5;
      roundRectPath(ctx, px - 16, py - 13, 32, 26, 5);
      ctx.fill();
      ctx.stroke();
      // Paper slot
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px - 9, py - 18, 18, 7);
      ctx.strokeRect(px - 9, py - 18, 18, 7);
      // Blinking error LED
      ctx.fillStyle = Math.sin(time * 12) > 0 ? '#ff3b30' : '#ff9f1c';
      ctx.beginPath();
      ctx.arc(px + 9, py - 4, 3.2, 0, Math.PI * 2);
      ctx.fill();
      // Tiny LCD screen
      ctx.fillStyle = '#2c4a3e';
      ctx.fillRect(px - 11, py - 6, 14, 6);
    }
  } else if (obs.type === 'missile') {
    if (obs.state === 'warning') {
      // Flashing ! indicator pinned to the visible right edge (works in portrait too!)
      const pulse = 0.65 + 0.35 * Math.sin(time * 24);
      const visibleRight = view ? Math.min(WORLD_WIDTH, view.camX + view.viewW) : WORLD_WIDTH;
      const badgeX = visibleRight - 42;
      const badgeY = obs.y;
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = '#ff4757';
      ctx.strokeStyle = '#24141c';
      ctx.lineWidth = 3;
      roundRectPath(ctx, badgeX - 20, badgeY - 20, 40, 40, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fff9ec';
      ctx.font = '900 24px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', badgeX, badgeY + 1);

      // Horizontal sight line hint
      ctx.strokeStyle = 'rgba(255, 71, 87, 0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(badgeX - 24, badgeY);
      ctx.lineTo(badgeX - 150, badgeY);
      ctx.stroke();
      ctx.restore();
    } else {
      // Flying spinning coffee mug or red stapler!
      ctx.translate(obs.x, obs.y);
      // Speed wake
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(22, -7);
      ctx.lineTo(54, -7);
      ctx.moveTo(26, 4);
      ctx.lineTo(48, 4);
      ctx.stroke();

      ctx.rotate(obs.spin);
      if (obs.variant === 'stapler') {
        // Iconic red office stapler
        ctx.fillStyle = '#d9383a';
        ctx.strokeStyle = '#2c1416';
        ctx.lineWidth = 2.6;
        roundRectPath(ctx, -22, -10, 44, 15, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#4a4e57';
        roundRectPath(ctx, -20, 4, 40, 7, 3);
        ctx.fill();
        ctx.stroke();
      } else {
        // Flying hot coffee mug
        ctx.fillStyle = '#f8f5ef';
        ctx.strokeStyle = '#2a2220';
        ctx.lineWidth = 2.6;
        // Handle
        ctx.beginPath();
        ctx.arc(15, 0, 8, -Math.PI / 2, Math.PI / 2);
        ctx.stroke();
        // Mug body
        roundRectPath(ctx, -16, -14, 30, 28, 5);
        ctx.fill();
        ctx.stroke();
        // Coffee stripe + cheeky text band
        ctx.fillStyle = '#c85a32';
        ctx.fillRect(-14, -4, 26, 8);
        ctx.fillStyle = '#4d2c19';
        ctx.fillRect(-13, -12, 24, 5);
      }
    }
  }

  ctx.restore();
}

export function drawCollectible(ctx, item, time) {
  const bob = Math.sin(time * 6 + item.phase) * 5;
  ctx.save();
  ctx.translate(item.x, item.y + bob);

  if (item.kind === 'espresso') {
    // Golden aura
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 24);
    glow.addColorStop(0, 'rgba(255, 214, 92, 0.55)');
    glow.addColorStop(1, 'rgba(255, 214, 92, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();

    // Steam wisps
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, -14);
    ctx.quadraticCurveTo(-8, -20, -3, -24);
    ctx.moveTo(4, -14);
    ctx.quadraticCurveTo(8, -20, 3, -24);
    ctx.stroke();

    // Espresso cup
    ctx.fillStyle = '#ffcf56';
    ctx.strokeStyle = '#3b2410';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(11, 0, 5.5, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    roundRectPath(ctx, -11, -10, 22, 20, 5);
    ctx.fill();
    ctx.stroke();
    // Lightning bolt badge
    ctx.fillStyle = '#3b2410';
    ctx.beginPath();
    ctx.moveTo(2, -6);
    ctx.lineTo(-4, 1);
    ctx.lineTo(0, 1);
    ctx.lineTo(-2, 7);
    ctx.lineTo(5, -1);
    ctx.lineTo(1, -1);
    ctx.closePath();
    ctx.fill();
  } else {
    // Pink frosted office donut
    ctx.fillStyle = '#e2a35b';
    ctx.strokeStyle = '#4a2b14';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Frosting
    ctx.fillStyle = '#ff7eb6';
    ctx.beginPath();
    ctx.arc(0, -1, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // Donut hole
    ctx.fillStyle = '#fff3e2';
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Sprinkles
    const sprinkles = [
      [-6, -6, '#ffe066'],
      [6, -5, '#64dfdf'],
      [7, 4, '#ffffff'],
      [-5, 6, '#ffe066'],
    ];
    for (const [sx, sy, color] of sprinkles) {
      ctx.fillStyle = color;
      ctx.fillRect(sx - 1.5, sy - 1, 3.5, 2);
    }
  }

  ctx.restore();
}

export function drawParticles(ctx, particles) {
  for (const p of particles) {
    const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle || 0);

    if (p.shape === 'paper') {
      ctx.fillStyle = p.color;
      ctx.strokeStyle = 'rgba(40,36,48,0.35)';
      ctx.lineWidth = 1;
      ctx.fillRect(-p.size, -p.size * 0.7, p.size * 2, p.size * 1.4);
      ctx.strokeRect(-p.size, -p.size * 0.7, p.size * 2, p.size * 1.4);
    } else if (p.shape === 'arc') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, p.size, -2.3, -0.8);
      ctx.stroke();
    } else if (p.shape === 'wood') {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9);
    } else if (p.shape === 'smoke') {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, 0, p.size * (1 + (1 - alpha) * 0.9), 0, Math.PI * 2);
      ctx.fill();
    } else if (p.shape === 'ember') {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(0, 0, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

export function drawPopups(ctx, popups) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const pop of popups) {
    const alpha = Math.max(0, Math.min(1, pop.life / pop.maxLife));
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${pop.size || 18}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(22, 18, 28, 0.85)';
    ctx.strokeText(pop.text, pop.x, pop.y);
    ctx.fillStyle = pop.color || '#ffdf6b';
    ctx.fillText(pop.text, pop.x, pop.y);
  }
  ctx.restore();
}

export function drawZoneBanner(ctx, banner, view = null) {
  if (!banner || banner.life <= 0) return;
  const alpha = Math.min(1, banner.life / 0.4, (banner.maxLife - banner.life) / 0.25);
  const vLeft = view ? view.camX : 0;
  const vWidth = view ? view.viewW : WORLD_WIDTH;
  ctx.save();
  ctx.globalAlpha = Math.max(0, alpha);
  const w = Math.min(320, vWidth - 44);
  const h = 40;
  const x = vLeft + (vWidth - w) / 2;
  const y = CEILING_Y + 18;
  ctx.fillStyle = 'rgba(22, 18, 30, 0.84)';
  ctx.strokeStyle = '#ffcf56';
  ctx.lineWidth = 2.5;
  roundRectPath(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#fff7df';
  ctx.font = '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(banner.text, vLeft + vWidth / 2, y + h / 2 + 1);
  ctx.restore();
}

// Compact live altitude bar on the visible left edge of the playfield
export function drawAltitudeMeter(ctx, tableY, chain, view = null) {
  const barX = (view ? view.camX : 0) + 14;
  const topY = CEILING_Y + 24;
  const bottomY = FLOOR_Y - 24;
  const barH = bottomY - topY;
  const ratio = Math.max(0, Math.min(1, (FLOOR_Y - tableY) / (FLOOR_Y - CEILING_Y)));

  ctx.save();
  ctx.fillStyle = 'rgba(20, 18, 28, 0.32)';
  roundRectPath(ctx, barX, topY, 8, barH, 4);
  ctx.fill();

  const fillH = Math.max(8, barH * ratio);
  ctx.fillStyle = chain >= 6 ? '#ff7640' : chain >= 3 ? '#ffcf56' : '#64dfdf';
  roundRectPath(ctx, barX, bottomY - fillH, 8, fillH, 4);
  ctx.fill();

  // Indicator pip
  const pipY = bottomY - fillH;
  ctx.fillStyle = '#fff9ec';
  ctx.strokeStyle = '#201a28';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(barX + 4, pipY, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
