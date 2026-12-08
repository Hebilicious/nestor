import type { BrowserAcidCat } from "@nestor/browser-runtime";
import { inject } from "vue";
import type { InjectionKey } from "vue";

export const acidCatKey: InjectionKey<BrowserAcidCat> =
  Symbol("nestor-acidcat");

export function useAcidCat(): BrowserAcidCat {
  const root = inject(acidCatKey);
  if (root === undefined) {
    throw new Error("The page AcidCat session was not provided");
  }
  return root;
}
