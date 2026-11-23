import type { CSSProperties } from "react";

function luminance(hex: string): number {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** CSS variables that re-colour a whole subtree with the assistant's accent colour. */
export function brandStyle(color: string): CSSProperties {
  const valid = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#1f7a63";
  return {
    "--accent": valid,
    "--accent-strong": `color-mix(in srgb, ${valid} 80%, black)`,
    "--accent-soft": `color-mix(in srgb, ${valid} 12%, white)`,
    // Dark text on light accents, white text on dark ones.
    "--on-accent": luminance(valid) > 0.4 ? "#1d2733" : "#ffffff",
  } as CSSProperties;
}

export function shareUrl(slug: string): string {
  return `${window.location.origin}${window.location.pathname}#/chat/${slug}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this text", text);
    return false;
  }
}
