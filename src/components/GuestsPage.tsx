import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getGuests } from "../lib/firestore";
import { User } from "lucide-react";

function GuestSkeleton() {
  return (
    <div className="flex items-center gap-4 p-4 sm:p-5 bg-paper-soft border border-rule rounded-lg animate-pulse">
      <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-rule-soft flex-shrink-0" />
      <div className="flex-grow space-y-2 min-w-0">
        <div className="h-5 bg-rule-soft rounded w-1/2" />
        <div className="h-3 bg-rule-soft rounded w-full" />
        <div className="h-3 bg-rule-soft rounded w-4/5" />
      </div>
    </div>
  );
}

export default function GuestsPage() {
  const [guests, setGuests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getGuests().then(data => {
      setGuests(data);
      setLoading(false);
    });
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-5 sm:px-8 pt-8 sm:pt-16">
      <header className="mb-10 sm:mb-14">
        <p className="text-[11px] uppercase tracking-[0.28em] text-ink-faint mb-4">
          The Longest Interview · Guests
        </p>
        <h1 className="font-serif text-5xl sm:text-6xl lg:text-7xl leading-[0.95] text-ink mb-4 tracking-tight">
          <span className="italic">The thinkers,</span>
          <span className="text-ink-faint"> creators, and guests.</span>
        </h1>
        <p className="text-base sm:text-lg text-ink-muted max-w-2xl leading-relaxed">
          Everyone who's appeared on the show — tap a name to see what they recommended.
        </p>
      </header>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 8 }).map((_, i) => <GuestSkeleton key={i} />)}
        </div>
      ) : guests.length === 0 ? (
        <div className="text-center py-20 border-y border-rule">
          <p className="font-serif italic text-2xl text-ink-muted mb-2">No guests yet.</p>
          <p className="text-sm text-ink-faint">Check back soon.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {guests.map((g) => (
            <Link
              key={g.id}
              to={`/guests/${g.id}`}
              className="group flex items-center gap-4 p-4 sm:p-5 bg-paper-soft border border-rule rounded-lg hover:border-ink/40 transition-colors"
            >
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden bg-accent-soft flex-shrink-0 flex items-center justify-center text-accent">
                {g.imageUrl ? (
                  <img
                    src={g.imageUrl}
                    alt={g.name}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User className="w-7 h-7" />
                )}
              </div>
              <div className="min-w-0 flex-grow">
                <h2 className="font-serif text-xl text-ink group-hover:text-accent transition-colors leading-tight mb-0.5 truncate">
                  {g.name}
                </h2>
                {g.bio && (
                  <p className="text-sm text-ink-muted line-clamp-2 leading-snug">
                    {g.bio}
                  </p>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
