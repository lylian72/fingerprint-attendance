"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function LiveAttendanceRefresh() {
  const router = useRouter();

  useEffect(() => {
    const events = new EventSource("/api/device/events");
    const onUpdate = (event: Event) => {
      const update = JSON.parse((event as MessageEvent<string>).data) as { type?: string };
      if (update.type === "attendance") router.refresh();
    };
    events.addEventListener("update", onUpdate);
    return () => {
      events.removeEventListener("update", onUpdate);
      events.close();
    };
  }, [router]);

  return null;
}
