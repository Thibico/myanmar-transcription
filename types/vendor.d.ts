declare module "is-zawgyi" {
  /** Returns true when the string is detected as Zawgyi-encoded Burmese. */
  export default function isZawgyi(text: string): boolean;
}

declare module "rabbit-node" {
  const Rabbit: {
    zg2uni(text: string): string;
    uni2zg(text: string): string;
  };
  export default Rabbit;
}
