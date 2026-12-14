declare module 'svgpath' {
  interface SvgPath {
    abs(): SvgPath;
    rel(): SvgPath;
    scale(sx: number, sy?: number): SvgPath;
    translate(x: number, y?: number): SvgPath;
    rotate(angle: number, rx?: number, ry?: number): SvgPath;
    matrix(m: number[]): SvgPath;
    transform(str: string): SvgPath;
    round(d?: number): SvgPath;
    unarc(): SvgPath;
    unshort(): SvgPath;
    toString(): string;
    iterate(
      iterator: (
        segment: (string | number)[],
        index: number,
        x: number,
        y: number
      ) => (string | number)[][] | void,
      keepLazyStack?: boolean
    ): SvgPath;
  }

  function svgpath(path: string): SvgPath;
  export default svgpath;
}
