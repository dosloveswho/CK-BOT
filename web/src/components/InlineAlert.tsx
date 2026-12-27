type AlertVariant = "error" | "success" | "warning" | "info";

interface InlineAlertProps {
  variant: AlertVariant;
  children: React.ReactNode;
  className?: string;
}

const ALERT_STYLES: Record<AlertVariant, { accent: string; text: string; role: "alert" | "status" }> = {
  error: {
    accent: "border-l-[#9e3535]",
    text: "text-[#d46a6a]",
    role: "alert",
  },
  success: {
    accent: "border-l-[#8d9968]",
    text: "text-[#a8b482]",
    role: "status",
  },
  warning: {
    accent: "border-l-[#c4a35a]",
    text: "text-[#d1b470]",
    role: "status",
  },
  info: {
    accent: "border-l-[#8f8a7f]",
    text: "text-[#b4afa3]",
    role: "status",
  },
};

export function InlineAlert({ variant, children, className = "" }: InlineAlertProps) {
  const style = ALERT_STYLES[variant];
  return (
    <div
      role={style.role}
      className={`rounded-[2px] border border-[#2c2b28] border-l-2 bg-[#181816] px-4 py-3 text-xs leading-relaxed ${style.accent} ${style.text} ${className}`}
    >
      {children}
    </div>
  );
}
