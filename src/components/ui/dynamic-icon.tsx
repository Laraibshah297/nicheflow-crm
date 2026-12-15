import { icons, type LucideProps } from "lucide-react";

/** Render a lucide icon by name (blueprints store icon names as strings). Server-only usage keeps bundles small. */
export function DynamicIcon({ name, ...props }: { name?: string } & LucideProps) {
  const Icon = (name && icons[name as keyof typeof icons]) || icons.Circle;
  return <Icon {...props} />;
}
