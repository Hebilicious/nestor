import type { WebMcp } from "@nestor/acidcat";
import { Predicate } from "effect";

// BOUNDARY: Browser modelContext exposure is experimental and untyped until checked at runtime.
export function discoverModelContext(
  documentValue: unknown
): WebMcp.ModelContext | undefined {
  const view = Predicate.hasProperty(documentValue, "defaultView")
    ? documentValue.defaultView
    : undefined;
  const navigatorValue = Predicate.hasProperty(view, "navigator")
    ? view.navigator
    : undefined;
  return modelContextOf(documentValue) ?? modelContextOf(navigatorValue);
}

// BOUNDARY: Check experimental host API for callable registerTool before wrapping.
function modelContextOf(value: unknown): WebMcp.ModelContext | undefined {
  if (!Predicate.hasProperty(value, "modelContext")) {
    return undefined;
  }
  const context = value.modelContext;
  if (
    !Predicate.hasProperty(context, "registerTool") ||
    !Predicate.isFunction(context.registerTool)
  ) {
    return undefined;
  }
  const register = context.registerTool;
  return {
    registerTool: (tool, options) => {
      const answer: unknown = register.call(context, tool, options);
      return answer;
    },
  };
}
