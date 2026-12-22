"use client";

import React, { forwardRef } from "react";

type MotionProps = { initial?: unknown; animate?: unknown; exit?: unknown; transition?: unknown };

function fade<T extends HTMLElement>(tag: "div" | "span" | "p") {
  const Component = forwardRef<T, React.HTMLAttributes<T> & MotionProps>(function Fade(props, ref) {
    const attrs = { ...props };
    delete attrs.initial;
    delete attrs.animate;
    delete attrs.exit;
    delete attrs.transition;
    return React.createElement(tag, { ...attrs, ref, className: `${attrs.className ?? ""} animate-fadeIn` });
  });
  Component.displayName = `Fade(${tag})`;
  return Component;
}

export const motion = {
  div: fade<HTMLDivElement>("div"),
  span: fade<HTMLSpanElement>("span"),
  p: fade<HTMLParagraphElement>("p"),
};

export const AnimatePresence: React.FC<{ children: React.ReactNode; mode?: string }> = ({ children }) => {
  return <>{children}</>;
};

export default motion;
