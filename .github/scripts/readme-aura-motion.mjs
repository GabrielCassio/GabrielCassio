import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const marker = 'data-readme-aura-motion="v8"';
const targets = {
  0: { blurCount: 2 },
  2: { blurCount: 3 },
  4: { blurCount: 3 },
};

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '../..');
const readmePath = path.resolve(repositoryRoot, process.argv[2] ?? 'README.md');
const assetsPath = path.resolve(repositoryRoot, process.argv[3] ?? '.github/assets');
const readmeDirectory = path.dirname(readmePath);
const minimumCurveSegments = 20;
const maximumCurveSegments = 28;
const trajectoryRounds = 2;
let readme = readFileSync(readmePath, 'utf8');

function getSvgGeometry(svg, assetPath) {
  const root = svg.match(/<svg\b([^>]*)>/i)?.[1];
  if (!root) throw new Error(`Missing SVG root in ${assetPath}`);

  const viewBox = root.match(/\bviewBox="([^"]+)"/)?.[1];
  if (!viewBox) throw new Error(`Missing viewBox in ${assetPath}`);

  const [x, y, width, height] = viewBox.split(/[ ,]+/).map(Number);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error(`Invalid viewBox in ${assetPath}: ${viewBox}`);
  }

  const filters = [...svg.matchAll(/<filter\b([^>]*)>([\s\S]*?)<\/filter>/g)];
  const blurFilters = filters.filter(([, attributes]) => /\bid="blurGlow"/.test(attributes));
  if (blurFilters.length !== 1) {
    throw new Error(`Expected one blurGlow filter in ${assetPath}; found ${blurFilters.length}`);
  }
  const deviation = blurFilters[0][2].match(/<feGaussianBlur\b[^>]*\bstdDeviation="([^"]+)"/)?.[1];
  const sigma = Number(deviation);
  if (!Number.isFinite(sigma)) throw new Error(`Missing blurGlow deviation in ${assetPath}`);

  const clipPaths = [...svg.matchAll(/<clipPath\b[^>]*>([\s\S]*?)<\/clipPath>/g)];
  const outerClip = clipPaths
    .map(([, contents]) => contents.match(/<path\b([^>]*)>/)?.[1])
    .find((attributes) => {
      if (!attributes) return false;
      return ['x', 'y', 'width', 'height'].every((attribute) => {
        const value = Number(attributes.match(new RegExp(`\\b${attribute}="([^"]+)"`))?.[1]);
        const expected = { x, y, width, height }[attribute];
        return Number.isFinite(value) && value === expected;
      });
    });
  const clipPathData = outerClip?.match(/\bd="([^"]+)"/)?.[1];
  const cornerRadii = clipPathData?.match(/\ba\s*([-+.\d]+)[ ,]+([-+.\d]+)/i);

  return {
    x,
    y,
    width,
    height,
    sigma,
    cornerRadiusX: cornerRadii ? Number(cornerRadii[1]) : 0,
    cornerRadiusY: cornerRadii ? Number(cornerRadii[2]) : 0,
  };
}

function getNumberAttribute(tag, attribute, assetPath) {
  const value = tag.match(new RegExp(`\\b${attribute}="([^"]+)"`))?.[1];
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new Error(`Missing or invalid ${attribute} on radius blur in ${assetPath}`);
  }
  return number;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function createRandom(seedText) {
  let seed = 2166136261;
  for (const character of seedText) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  }
  let state = seed >>> 0 || 0x9e3779b9;

  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function getMotionBounds(geometry, ellipse) {
  const { x, y, width, height, cornerRadiusX, cornerRadiusY } = geometry;
  const edgeClearanceX = Math.max(1, Math.min(ellipse.rx, width) * 0.015);
  const edgeClearanceY = Math.max(1, Math.min(ellipse.ry, height) * 0.015);

  return {
    minX: x + cornerRadiusX + edgeClearanceX,
    maxX: x + width - cornerRadiusX - edgeClearanceX,
    minY: y + cornerRadiusY + edgeClearanceY,
    maxY: y + height - cornerRadiusY - edgeClearanceY,
  };
}

function shuffle(values, random) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [values[index], values[swapIndex]] = [values[swapIndex], values[index]];
  }
  return values;
}

function getAnchors(start, bounds, random, segmentCount) {
  const count = segmentCount - 1;
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  const edgeZones = [
    [0.005, 0.06, 0.005, 0.06],
    [0.44, 0.56, 0.005, 0.06],
    [0.94, 0.995, 0.005, 0.06],
    [0.94, 0.995, 0.44, 0.56],
    [0.94, 0.995, 0.94, 0.995],
    [0.44, 0.56, 0.94, 0.995],
    [0.005, 0.06, 0.94, 0.995],
    [0.005, 0.06, 0.44, 0.56],
  ];
  const points = edgeZones.map(([minX, maxX, minY, maxY]) => ({
    x: bounds.minX + (minX + random() * (maxX - minX)) * spanX,
    y: bounds.minY + (minY + random() * (maxY - minY)) * spanY,
  }));
  const remaining = count - points.length;
  const rows = Math.max(3, Math.round(Math.sqrt((remaining * spanY) / spanX)));
  const columns = Math.ceil(remaining / rows);
  const cells = [];

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      cells.push({ row, column });
    }
  }

  points.push(
    ...shuffle(cells, random)
      .slice(0, remaining)
      .map(({ row, column }) => ({
        x: bounds.minX + ((column + 0.05 + random() * 0.9) / columns) * spanX,
        y: bounds.minY + ((row + 0.05 + random() * 0.9) / rows) * spanY,
      })),
  );

  return [start, ...shuffle(points, random)];
}

function limitTangentToBounds(point, tangent, bounds) {
  const xRoom = Math.min(point.x - bounds.minX, bounds.maxX - point.x);
  const yRoom = Math.min(point.y - bounds.minY, bounds.maxY - point.y);
  const xScale = tangent.x === 0 ? 1 : (3 * xRoom) / Math.abs(tangent.x);
  const yScale = tangent.y === 0 ? 1 : (3 * yRoom) / Math.abs(tangent.y);
  const scale = Math.min(1, xScale, yScale);
  return { x: tangent.x * scale, y: tangent.y * scale };
}

function getTangents(anchors, bounds, random, entryVector) {
  return anchors.map((point, index) => {
    const previous = anchors[(index - 1 + anchors.length) % anchors.length];
    const next = anchors[(index + 1) % anchors.length];
    const tension = 0.35 + random() * 0.3;
    let tangent = {
      x: (next.x - previous.x) * tension,
      y: (next.y - previous.y) * tension,
    };

    if (index === 0 && Math.hypot(entryVector.x, entryVector.y) > 0.001) {
      const directionLength = Math.hypot(entryVector.x, entryVector.y);
      const tangentLength = Math.min(
        Math.hypot(next.x - point.x, next.y - point.y) * tension,
        Math.sqrt((bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY)) * 0.35,
      );
      tangent = {
        x: (entryVector.x / directionLength) * tangentLength,
        y: (entryVector.y / directionLength) * tangentLength,
      };
    }

    return limitTangentToBounds(point, tangent, bounds);
  });
}

function getCubicPoint(segment, progress) {
  const inverse = 1 - progress;
  const inverseSquared = inverse * inverse;
  const progressSquared = progress * progress;
  return {
    x:
      inverseSquared * inverse * segment.start.x +
      3 * inverseSquared * progress * segment.control1.x +
      3 * inverse * progressSquared * segment.control2.x +
      progressSquared * progress * segment.end.x,
    y:
      inverseSquared * inverse * segment.start.y +
      3 * inverseSquared * progress * segment.control1.y +
      3 * inverse * progressSquared * segment.control2.y +
      progressSquared * progress * segment.end.y,
  };
}

function getSegments(anchors, tangents, bounds, assetPath) {
  return anchors.map((start, index) => {
    const end = anchors[(index + 1) % anchors.length];
    const startTangent = tangents[index];
    const endTangent = tangents[(index + 1) % tangents.length];
    const segment = {
      start,
      control1: {
        x: start.x + startTangent.x / 3,
        y: start.y + startTangent.y / 3,
      },
      control2: {
        x: end.x - endTangent.x / 3,
        y: end.y - endTangent.y / 3,
      },
      end,
    };

    for (const point of [segment.control1, segment.control2]) {
      if (
        point.x < bounds.minX - 0.0001 ||
        point.x > bounds.maxX + 0.0001 ||
        point.y < bounds.minY - 0.0001 ||
        point.y > bounds.maxY + 0.0001
      ) {
        throw new Error(`Motion control point exceeds safe bounds in ${assetPath}`);
      }
    }
    return segment;
  });
}

function formatNumber(number) {
  return String(Number(number.toFixed(4)));
}

function buildMotionPath(segments, origin) {
  const path = segments.map((segment) => {
    const control1 = {
      x: segment.control1.x - origin.x,
      y: segment.control1.y - origin.y,
    };
    const control2 = {
      x: segment.control2.x - origin.x,
      y: segment.control2.y - origin.y,
    };
    const end = { x: segment.end.x - origin.x, y: segment.end.y - origin.y };
    return `C ${formatNumber(control1.x)} ${formatNumber(control1.y)} ${formatNumber(control2.x)} ${formatNumber(control2.y)} ${formatNumber(end.x)} ${formatNumber(end.y)}`;
  });
  return `M 0 0 ${path.join(' ')}`;
}

function measurePath(segments, samplesPerSegment = 64) {
  const segmentLengths = [];
  let totalLength = 0;

  for (const segment of segments) {
    let previous = segment.start;
    let segmentLength = 0;
    for (let sample = 1; sample <= samplesPerSegment; sample += 1) {
      const point = getCubicPoint(segment, sample / samplesPerSegment);
      segmentLength += Math.hypot(point.x - previous.x, point.y - previous.y);
      previous = point;
    }
    segmentLengths.push(segmentLength);
    totalLength += segmentLength;
  }

  if (totalLength <= 0) throw new Error('Generated radius-blur path has no length');
  return { segmentLengths, totalLength };
}

function makeMotionAnimation(path, duration, begin, keyPoints, keyTimes) {
  // Arc-length-based keyTimes keep a constant travel speed around the brief dwell.
  return `<animateMotion path="${path}" dur="${formatNumber(duration)}s" begin="${begin}" calcMode="linear" keyPoints="${keyPoints.map(formatNumber).join(';')}" keyTimes="${keyTimes.map(formatNumber).join(';')}" repeatCount="indefinite"/>`;
}

function makeEntryAnimations(ellipse, start, duration, begin) {
  // Absolute timing avoids unreliable child-animation syncbase events in Chromium.
  const motionBegin = `${formatNumber(begin + duration)}s`;
  if (duration <= 0.001) return { markup: '', motionBegin };

  const xAnimation = `<animate attributeName="cx" values="${formatNumber(ellipse.cx)};${formatNumber(start.x)}" dur="${formatNumber(duration)}s" begin="${formatNumber(begin)}s" calcMode="linear" fill="freeze"/>`;
  const yAnimation = `<animate attributeName="cy" values="${formatNumber(ellipse.cy)};${formatNumber(start.y)}" dur="${formatNumber(duration)}s" begin="${formatNumber(begin)}s" calcMode="linear" fill="freeze"/>`;
  return { markup: `${xAnimation}${yAnimation}`, motionBegin };
}

function getMotionMarkup(geometry, ellipse, componentIndex, blurIndex, assetPath) {
  const bounds = getMotionBounds(geometry, ellipse);
  const random = createRandom(
    `${componentIndex}:${blurIndex}:${ellipse.cx}:${ellipse.cy}:${ellipse.rx}:${ellipse.ry}`,
  );
  const segmentCount =
    minimumCurveSegments +
    Math.floor(random() * (maximumCurveSegments - minimumCurveSegments + 1));
  const startInsetX = Math.max(0.5, (bounds.maxX - bounds.minX) * 0.002);
  const startInsetY = Math.max(0.5, (bounds.maxY - bounds.minY) * 0.002);
  const start = {
    x: clamp(ellipse.cx, bounds.minX + startInsetX, bounds.maxX - startInsetX),
    y: clamp(ellipse.cy, bounds.minY + startInsetY, bounds.maxY - startInsetY),
  };
  const entryVector = { x: start.x - ellipse.cx, y: start.y - ellipse.cy };
  const anchors = [start];
  for (let round = 0; round < trajectoryRounds; round += 1) {
    anchors.push(
      ...getAnchors(anchors.at(-1), bounds, random, segmentCount).slice(1),
    );
  }
  const tangents = getTangents(anchors, bounds, random, entryVector);
  const segments = getSegments(anchors, tangents, bounds, assetPath);
  const { segmentLengths, totalLength } = measurePath(segments);
  const speedRandom = createRandom(
    `${componentIndex}:${blurIndex}:${ellipse.cx}:${ellipse.cy}:${ellipse.rx}:${ellipse.ry}:speed`,
  );
  const speed = Math.sqrt(geometry.width * geometry.height) * (0.025 + speedRandom() * 0.02);
  const travelDuration = totalLength / speed;
  const entryDistance = Math.hypot(entryVector.x, entryVector.y);
  const entryDuration = entryDistance / speed;
  const initialDelay = random() * 8;
  const pauseDuration = 0.25 + random() * 0.5;
  const pauseSegment = 2 + Math.floor(random() * (segments.length - 4));
  const pausePoint = segmentLengths.slice(0, pauseSegment).reduce((sum, length) => sum + length, 0) / totalLength;
  const totalDuration = travelDuration + pauseDuration;
  const pauseStart = (pausePoint * travelDuration) / totalDuration;
  const pauseEnd = (pausePoint * travelDuration + pauseDuration) / totalDuration;
  const path = buildMotionPath(segments, start);
  const entry = makeEntryAnimations(
    ellipse,
    start,
    entryDuration,
    initialDelay,
  );
  const keyPoints = [0, pausePoint, pausePoint, 1];
  const keyTimes = [0, pauseStart, pauseEnd, 1];

  return `${entry.markup}${makeMotionAnimation(
    path,
    totalDuration,
    entry.motionBegin,
    keyPoints,
    keyTimes,
  )}`;
}

function animateRadiusBlurs(svg, componentIndex, assetPath) {
  const geometry = getSvgGeometry(svg, assetPath);
  let blurIndex = 0;
  const animatedSvg = svg.replace(/<ellipse\b([^>]*)>([\s\S]*?)<\/ellipse>/g, (element, attributes, children) => {
    const tag = `<ellipse${attributes}>`;
    if (!/\bfilter="url\(#blurGlow\)"/.test(tag)) return element;

    if (attributes.includes(marker) && children.includes('<animateMotion')) {
      blurIndex += 1;
      return element;
    }

    const ellipse = {
      cx: getNumberAttribute(tag, 'cx', assetPath),
      cy: getNumberAttribute(tag, 'cy', assetPath),
      rx: getNumberAttribute(tag, 'rx', assetPath),
      ry: getNumberAttribute(tag, 'ry', assetPath),
    };
    if (ellipse.rx <= 0 || ellipse.ry <= 0) {
      throw new Error(`Radius blur must have positive radii in ${assetPath}`);
    }

    const motionMarkup = getMotionMarkup(geometry, ellipse, componentIndex, blurIndex, assetPath);
    blurIndex += 1;
    const cleanAttributes = attributes.replace(/\sdata-readme-aura-motion="v\d+"/g, '');
    const cleanChildren = children.replace(/<animate(?:Motion)?\b[^>]*\/>/g, '');
    return `<ellipse${cleanAttributes} ${marker}>${cleanChildren}${motionMarkup}</ellipse>`;
  });

  if (blurIndex !== targets[componentIndex].blurCount) {
    throw new Error(
      `Expected ${targets[componentIndex].blurCount} original radius blurs in component ${componentIndex}; found ${blurIndex}`,
    );
  }

  return animatedSvg;
}

for (const componentIndex of Object.keys(targets)) {
  const referencePattern = new RegExp(
    `(!\\[readme-aura-component-${componentIndex}\\]\\()([^\\s)]+)(\\s+"Generated by readme-aura"\\))`,
  );
  const matches = [...readme.matchAll(new RegExp(referencePattern.source, 'g'))];
  if (matches.length !== 1) {
    throw new Error(`Expected one README reference for component ${componentIndex}; found ${matches.length}`);
  }

  const [, prefix, reference, suffix] = matches[0];
  let inputPath = path.resolve(readmeDirectory, reference);
  const relativePath = path.relative(assetsPath, inputPath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Component ${componentIndex} is outside the assets directory: ${reference}`);
  }

  const svg = readFileSync(inputPath, 'utf8');
  const animatedSvg = animateRadiusBlurs(svg, componentIndex, inputPath);
  writeFileSync(inputPath, animatedSvg);

  const outputReference = `./${path.relative(readmeDirectory, inputPath).split(path.sep).join('/')}`;
  readme = readme.replace(`${prefix}${reference}${suffix}`, `${prefix}${outputReference}${suffix}`);
}

writeFileSync(readmePath, readme);
