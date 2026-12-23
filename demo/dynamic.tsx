import { lazy, Suspense, type ComponentType, type ReactNode } from "react";

/** next/dynamic without Next.js, only for the demo. */
export default function dynamic(load: () => Promise<any>, { loading }: { loading?: () => ReactNode } = {}) {
  const Part = lazy(() => load().then((part) => ({ default: (part.default ?? part) as ComponentType<any> })));
  return (props: any) => <Suspense fallback={loading?.()}><Part {...props} /></Suspense>;
}
