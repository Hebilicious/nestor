import { Predicate } from "effect";
import type { VaporComponent } from "vue";

// BOUNDARY: vize types SFC imports as VDOM components; verify Vapor compilation marker at runtime.
export function vaporComponent(component: unknown): VaporComponent {
  if (
    !Predicate.hasProperty(component, "__vapor") ||
    component.__vapor !== true
  ) {
    throw new TypeError(
      "The component was not compiled for Vapor; check vue.compiler.vapor in vite.config.ts"
    );
  }
  // SAFETY: defineVaporComponent attaches __vapor: true checked immediately above.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated by __vapor marker check above.
  return component as VaporComponent;
}
