/** The name of a block, model or texture, with the namespace it is in. */
export class Identifier {
  readonly namespace: string;
  readonly path: string;

  constructor(namespace: string, path: string) {
    this.namespace = namespace;
    this.path = path;
  }

  toString() {
    return `${this.namespace}:${this.path}`;
  }

  withPrefix(prefix: string) {
    return new Identifier(this.namespace, prefix + this.path);
  }

  static create(path: string) {
    return new Identifier("minecraft", path);
  }

  static parse(id: string) {
    const at = id.indexOf(":");
    return new Identifier((at > 0 && id.slice(0, at)) || "minecraft", id.slice(at + 1));
  }
}
