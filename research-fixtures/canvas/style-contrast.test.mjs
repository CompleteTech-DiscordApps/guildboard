import assert from 'node:assert/strict';
import test from 'node:test';
import {assessTextContrast} from './style-contrast.mjs';

const pair = (textColor, fillColor, options = {}) => assessTextContrast({
  textElement: {color: textColor, opacity: options.textOpacity},
  containerElement: {color: fillColor, opacity: options.fillOpacity},
  backdrop: options.backdrop ?? '#ffffff',
  threshold: options.threshold ?? 4.5,
});

function independentRatio(foreground, background) {
  const first = independentLuminance(hexChannels(foreground));
  const second = independentLuminance(hexChannels(background));
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function hexChannels(hex) {
  return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
}

function independentLuminance(channels) {
  const [r, g, b] = channels.map((value) => value <= 0.04045
    ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function independentLayeredRatio(textHex, textOpacity, fillHex, fillOpacity, backdropHex) {
  const backdrop = hexChannels(backdropHex);
  const fill = hexChannels(fillHex).map((channel, i) =>
    channel * fillOpacity + backdrop[i] * (1 - fillOpacity));
  const foreground = hexChannels(textHex).map((channel, i) =>
    channel * textOpacity + fill[i] * (1 - textOpacity));
  const first = independentLuminance(foreground);
  const second = independentLuminance(fill);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test('matches independently calculated black and white reference contrast', () => {
  const blackOnWhite = pair('#000', '#fff');
  const whiteOnBlack = pair('#fff', '#000');
  assert.equal(blackOnWhite.contrastRatio, 21);
  assert.equal(whiteOnBlack.contrastRatio, 21);
  assert.equal(blackOnWhite.passes, true);
  assert.equal(independentRatio('#000000', '#ffffff'), 21);
});

test('resolves dark text on a light sticky and light text on a dark sticky', () => {
  const darkOnLight = pair('rgb(0 0 0)', '#ffff00');
  const lightOnDark = pair('white', '#000080');
  assert.equal(darkOnLight.status, 'known');
  assert.equal(darkOnLight.contrastRatio, Math.round(independentRatio('#000000', '#ffff00') * 100) / 100);
  assert.equal(darkOnLight.passes, true);
  assert.equal(lightOnDark.passes, true);
});

test('composites transparent fill through the known backdrop and honors paint order', () => {
  const transparentFill = pair('#000', '#0000', {backdrop: '#fff'});
  const halfOpaqueFill = pair('#000', '#00000080', {backdrop: '#fff'});
  assert.equal(transparentFill.contrastRatio, 21);
  assert.equal(pair('#000', 'transparent').contrastRatio, 21);
  assert.equal(halfOpaqueFill.status, 'known');
  assert.ok(halfOpaqueFill.contrastRatio < transparentFill.contrastRatio);
});

test('applies element opacity to fill and text before luminance comparison', () => {
  const opaque = pair('#000', '#fff', {backdrop: '#fff'});
  const fadedFill = pair('#000', '#000', {backdrop: '#fff', fillOpacity: 50});
  const fadedText = pair('#000', '#fff', {textOpacity: 50});
  assert.equal(opaque.contrastRatio, 21);
  assert.equal(fadedFill.contrastRatio,
    Math.round(independentLayeredRatio('#000000', 1, '#000000', 0.5, '#ffffff') * 100) / 100);
  assert.equal(fadedText.contrastRatio,
    Math.round(independentLayeredRatio('#000000', 0.5, '#ffffff', 1, '#ffffff') * 100) / 100);
  assert.ok(fadedFill.contrastRatio < opaque.contrastRatio);
  assert.ok(fadedText.contrastRatio < opaque.contrastRatio);
});

test('keeps threshold as an input and compares the unrounded ratio', () => {
  const exact = pair('#777', '#fff', {threshold: 4.47});
  const roundedToThreshold = pair('#777', '#fff', {threshold: 4.48});
  assert.equal(exact.contrastRatio, 4.48);
  assert.equal(exact.passes, true);
  assert.equal(roundedToThreshold.passes, false);
});

test('returns unknown when backdrop, layer order, colors, opacity, or threshold is not established', () => {
  const cases = [
    assessTextContrast({textElement: {color: '#000'}, containerElement: {color: '#fff'}, threshold: 4.5}),
    assessTextContrast({textElement: {color: '#000'}, containerElement: {color: '#fff'}, backdrop: '#ffffff80', threshold: 4.5}),
    assessTextContrast({textElement: {color: '#000'}, backdrop: '#fff', threshold: 4.5}),
    pair('not-a-color', '#fff'),
    pair('#000', 'rgb(300, 0, 0)'),
    pair('#000', 'rgb(1junk, 0, 0)'),
    pair('#000', 'rgba(0 0 0)'),
    pair('#000', '#fff', {fillOpacity: 101}),
    pair('#000', '#fff', {textOpacity: -1}),
    pair('#000', '#fff', {threshold: 0}),
  ];
  for (const result of cases) assert.equal(result.status, 'unknown');
});

test('always provides a non-color warning for consumers', () => {
  assert.match(pair('#000', '#fff').warning, /Pair color with a visible cue/);
});
