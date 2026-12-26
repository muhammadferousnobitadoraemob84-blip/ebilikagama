"use client";

import ChannelCard from "./ChannelCard";

interface Channel {
  id: string;
  name: string;
  twitchUsername: string;
  thumbnail: string | null;
  description: string | null;
  liveStatus: string;
  displayOrder: number;
}

interface ChannelSectionProps {
  title: string;
  channels: Channel[];
  id?: string;
}

export default function ChannelSection({ title, channels, id }: ChannelSectionProps) {
  if (channels.length === 0) return null;

  return (
    <section id={id} className="py-7 sm:py-10">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        {/* Section Title */}
        <div className="flex items-center gap-2.5 sm:gap-3 mb-5 sm:mb-7">
          <div className="w-1.5 h-7 sm:h-9 bg-gradient-to-b from-amber-300 via-emerald-400 to-emerald-600 rounded-full shadow-[0_0_14px_rgba(16,185,129,0.45)]" />
          <h2 className="text-white text-xl sm:text-2xl md:text-[1.7rem] font-bold tracking-tight">
            {title}
          </h2>
          <span className="shrink-0 text-[10px] sm:text-xs font-semibold text-emerald-100/90 bg-emerald-500/10 border border-emerald-400/25 rounded-full px-2.5 py-0.5">
            {channels.length}
          </span>
          <div className="flex-1 h-px bg-gradient-to-r from-amber-200/25 via-white/10 to-transparent ml-2 sm:ml-3" />
        </div>

        {/* Channel Grid — 2 cols on mobile, expanding on larger screens */}
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5 sm:gap-4">
          {channels.map((channel) => (
            <ChannelCard key={channel.id} channel={channel} />
          ))}
        </div>
      </div>
    </section>
  );
}
