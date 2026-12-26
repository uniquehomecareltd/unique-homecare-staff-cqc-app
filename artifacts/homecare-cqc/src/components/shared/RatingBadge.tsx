import { ReactNode } from "react";
import { cn, getRatingColor, getRatingColorSolid } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

interface RatingBadgeProps {
  rating?: string | null;
  className?: string;
  variant?: "solid" | "outline" | "dot";
}

export function RatingBadge({ rating, className, variant = "outline" }: RatingBadgeProps) {
  const isUnrated = !rating || rating === "Not yet rated";
  const displayRating = isUnrated ? "Not Rated" : rating;

  if (variant === "dot") {
    return (
      <div className={cn("flex items-center gap-2", className)}>
        <span className={cn("w-2 h-2 rounded-full", getRatingColorSolid(rating))} />
        <span className="text-sm font-medium">{displayRating}</span>
      </div>
    );
  }

  if (variant === "solid") {
    return (
      <Badge variant="secondary" className={cn("font-medium", getRatingColorSolid(rating), className)}>
        {displayRating}
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className={cn("font-medium border shadow-sm", getRatingColor(rating), className)}>
      {displayRating}
    </Badge>
  );
}
