import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

type AlertVariant = "error" | "success" | "warning" | "info";

interface InlineAlertProps {
  variant: AlertVariant;
  children: React.ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<
  AlertVariant,
  { container: string; icon: typeof AlertCircle; iconColor: string; role: "alert" | "status" }
> = {
  error: {
    container: "border-[#b43b40]/50 bg-[#b43b40]/12 text-[#f3c4c6]",
    icon: AlertCircle,
    iconColor: "text-[#e6787d]",
    role: "alert",
  },
  success: {
    container: "border-[#34a874]/35 bg-[#34a874]/10 text-[#a8e2c5]",
    icon: CheckCircle2,
    iconColor: "text-[#59c191]",
    role: "status",
  },
  warning: {
    container: "border-[#d99a2b]/40 bg-[#d99a2b]/10 text-[#f1cf8a]",
    icon: AlertTriangle,
    iconColor: "text-[#e7b455]",
    role: "status",
  },
  info: {
    container: "border-[#343b4a] bg-[#171a21] text-[#c9d1df]",
    icon: Info,
    iconColor: "text-[#9aa3b2]",
    role: "status",
  },
};

export function InlineAlert({ variant, children, className = "" }: InlineAlertProps) {
  const style = ALERT_STYLES[variant];
  const Icon = style.icon;
  return (
    <div
      role={style.role}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${style.container} ${className}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
