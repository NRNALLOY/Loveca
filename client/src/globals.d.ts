declare module "*.css";

declare module "*.png" {
  const src: string;
  export default src;
}

declare module "*.wasm" {
  const src: string;
  export default src;
}
