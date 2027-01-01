type PackageManifest = {
  name: string;
  version: string;
};

/** Build the browser import map from the same synced manifests used by the page. */
export function createImportMap(packageData: { packages: PackageManifest[] }) {
  const packages = packageData.packages;
  const core = packages.find((pkg) => pkg.name === "@orditojs/core");
  if (!core) {
    throw new Error("The synced package metadata is missing @orditojs/core. Run the docs sync first.");
  }
  const charts = packages.find((pkg) => pkg.name === "@orditojs/charts");
  if (!charts) {
    throw new Error("The synced package metadata is missing @orditojs/charts. Run the docs sync first.");
  }
  const animation = packages.find((pkg) => pkg.name === "@orditojs/animation");
  if (!animation) {
    throw new Error("The synced package metadata is missing @orditojs/animation. Run the docs sync first.");
  }

  return {
    imports: {
      "@orditojs/core": "/ordito-core.js",
      "@orditojs/core-original": `https://esm.sh/@orditojs/core@${core.version}`,
      "@orditojs/charts": `https://esm.sh/@orditojs/charts@${charts.version}?deps=@orditojs/core@${core.version}&external=@orditojs/core`,
      "@orditojs/animation": `https://esm.sh/@orditojs/animation@${animation.version}?deps=@orditojs/core@${core.version}&external=@orditojs/core`,
    },
  };
}
