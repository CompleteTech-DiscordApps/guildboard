const WARNING = 'Contrast is only one visual check. Pair color with a visible cue and review the actual text, focus, meaning, and use in context.';

const NAMED_COLORS = new Map([
  ['black', '#000000'], ['white', '#ffffff'], ['red', '#ff0000'],
  ['green', '#008000'], ['blue', '#0000ff'], ['yellow', '#ffff00'],
  ['gray', '#808080'], ['grey', '#808080'], ['silver', '#c0c0c0'],
  ['maroon', '#800000'], ['purple', '#800080'], ['fuchsia', '#ff00ff'],
  ['lime', '#00ff00'], ['olive', '#808000'], ['navy', '#000080'],
  ['teal', '#008080'], ['aqua', '#00ffff'], ['orange', '#ffa500'],
  ['rebeccapurple', '#663399'],
]);

function parseColor(value) {
  if (typeof value !== 'string') return null;
  let color = value.trim().toLowerCase();
  if (color === 'transparent') return {channels: [0, 0, 0], alpha: 0};
  color = NAMED_COLORS.get(color) ?? color;

  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(color);
  if (hex) {
    let digits = hex[1];
    if (digits.length <= 4) digits = [...digits].map((digit) => digit + digit).join('');
    const channels = [0, 2, 4].map((index) => Number.parseInt(digits.slice(index, index + 2), 16) / 255);
    const alpha = digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return {channels, alpha};
  }

  const rgb = /^rgba?\((.*)\)$/i.exec(color);
  if (!rgb) return null;
  const body = rgb[1].trim();
  const slashParts = body.split('/');
  if (slashParts.length > 2) return null;
  let channelParts;
  let alphaPart = slashParts[1]?.trim();
  if (slashParts[0].includes(',')) {
    if (slashParts.length !== 1) return null;
    channelParts = slashParts[0].split(',').map((part) => part.trim());
    if (channelParts.length === 4) alphaPart = channelParts.pop();
  } else {
    channelParts = slashParts[0].trim().split(/\s+/);
  }
  if (channelParts.length !== 3) return null;
  if (/^rgba\(/i.test(color) && alphaPart === undefined) return null;

  const channels = [];
  for (const part of channelParts) {
    const percent = part.endsWith('%');
    const numericPart = percent ? part.slice(0, -1) : part;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(numericPart)) return null;
    const number = Number(numericPart);
    if (!Number.isFinite(number) || (percent ? number < 0 || number > 100 : number < 0 || number > 255)) return null;
    channels.push(percent ? number / 100 : number / 255);
  }
  let alpha = 1;
  if (alphaPart !== undefined) {
    const percent = alphaPart.endsWith('%');
    const numericPart = percent ? alphaPart.slice(0, -1) : alphaPart;
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(numericPart)) return null;
    alpha = Number(numericPart);
    if (!Number.isFinite(alpha) || (percent ? alpha < 0 || alpha > 100 : alpha < 0 || alpha > 1)) return null;
    if (percent) alpha /= 100;
  }
  return {channels, alpha};
}

function validOpacity(opacity) {
  return opacity === undefined ? 1 :
    typeof opacity === 'number' && Number.isFinite(opacity) && opacity >= 0 && opacity <= 100
      ? opacity / 100 : null;
}

function composite(foreground, background, opacity = 1) {
  const alpha = foreground.alpha * opacity;
  return {
    channels: foreground.channels.map((channel, index) =>
      channel * alpha + background.channels[index] * (1 - alpha)),
    alpha: 1,
  };
}

function luminance(color) {
  const linear = color.channels.map((channel) => channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function unknown(reason, threshold) {
  return {status: 'unknown', reason, threshold, warning: WARNING};
}

/**
 * Assess a text/container pair in explicit paint order over a known opaque backdrop.
 * Element opacity uses a 0–100 scale; color alpha uses CSS conventions.
 */
export function assessTextContrast({textElement, containerElement, backdrop, threshold} = {}) {
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 1 || threshold > 21) {
    return unknown('Threshold must be a finite number from 1 through 21.', threshold);
  }
  const backdropColor = parseColor(backdrop);
  if (!backdropColor || backdropColor.alpha !== 1) {
    return unknown('A supported, known opaque backdrop is required.', threshold);
  }
  if (!containerElement || typeof containerElement !== 'object' ||
      !textElement || typeof textElement !== 'object') {
    return unknown('Both visible text and container elements are required in paint order.', threshold);
  }
  const containerColor = parseColor(containerElement.color);
  const textColor = parseColor(textElement.color);
  const containerOpacity = validOpacity(containerElement.opacity);
  const textOpacity = validOpacity(textElement.opacity);
  if (!containerColor || !textColor || containerOpacity === null || textOpacity === null) {
    return unknown('A color or element opacity is unsupported or invalid.', threshold);
  }

  const resolvedBackground = composite(containerColor, backdropColor, containerOpacity);
  const resolvedText = composite(textColor, resolvedBackground, textOpacity);
  const backgroundLuminance = luminance(resolvedBackground);
  const textLuminance = luminance(resolvedText);
  const ratio = (Math.max(backgroundLuminance, textLuminance) + 0.05) /
    (Math.min(backgroundLuminance, textLuminance) + 0.05);
  return {
    status: 'known',
    contrastRatio: Math.round(ratio * 100) / 100,
    passes: ratio >= threshold,
    threshold,
    warning: WARNING,
  };
}
