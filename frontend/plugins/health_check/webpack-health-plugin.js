class WebpackHealthPlugin {
  constructor() {
    this.status = "starting";
    this.errors = [];
  }

  apply(compiler) {
    compiler.hooks.invalid.tap("WebpackHealthPlugin", () => {
      this.status = "compiling";
      this.errors = [];
    });

    compiler.hooks.done.tap("WebpackHealthPlugin", (stats) => {
      this.errors = stats.compilation.errors.map((error) => error.message);
      this.status = stats.hasErrors() ? "error" : "ready";
    });
  }
}

module.exports = WebpackHealthPlugin;