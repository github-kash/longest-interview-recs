import React from "react";
import { BrowserRouter as Router, Routes, Route, Link, NavLink } from "react-router-dom";
import ExplorePage from "./components/ExplorePage";
import GuestsPage from "./components/GuestsPage";
import GuestProfilePage from "./components/GuestProfilePage";
import InsightsPage from "./components/InsightsPage";
import { Search, Users, BarChart3 } from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function App() {
  return (
    <Router>
      <div className="min-h-screen bg-paper text-ink font-sans">
        {/* Top nav */}
        <nav className="sticky top-0 z-40 bg-paper/85 backdrop-blur-md border-b border-rule">
          <div className="max-w-6xl mx-auto px-5 sm:px-8">
            <div className="flex items-center justify-between h-16">
              <Link to="/" className="flex items-baseline gap-2.5 group">
                <span className="font-serif italic font-semibold text-2xl tracking-tight text-ink group-hover:text-accent transition-colors">
                  Recs
                </span>
                <span className="hidden sm:inline text-[10px] uppercase tracking-[0.25em] text-ink-faint">
                  The Longest Interview
                </span>
              </Link>

              <div className="hidden sm:flex items-center gap-7">
                <NavLink
                  to="/"
                  end
                  className={({ isActive }) => cn(
                    "text-sm tracking-wide transition-colors",
                    isActive ? "text-ink font-medium" : "text-ink-muted hover:text-ink"
                  )}
                >
                  Explore
                </NavLink>
                <NavLink
                  to="/guests"
                  className={({ isActive }) => cn(
                    "text-sm tracking-wide transition-colors",
                    isActive ? "text-ink font-medium" : "text-ink-muted hover:text-ink"
                  )}
                >
                  Guests
                </NavLink>
                <NavLink
                  to="/insights"
                  className={({ isActive }) => cn(
                    "text-sm tracking-wide transition-colors",
                    isActive ? "text-ink font-medium" : "text-ink-muted hover:text-ink"
                  )}
                >
                  Insights
                </NavLink>
              </div>
            </div>
          </div>
        </nav>

        {/* Main */}
        <main className="pb-28 sm:pb-12">
          <Routes>
            <Route path="/" element={<ExplorePage />} />
            <Route path="/guests" element={<GuestsPage />} />
            <Route path="/guests/:guestId" element={<GuestProfilePage />} />
            <Route path="/insights" element={<InsightsPage />} />
          </Routes>
        </main>

        {/* Footer */}
        <footer className="border-t border-rule py-12 mt-16 hidden sm:block">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 text-center">
            <p className="font-serif italic text-lg text-ink mb-1">The Longest Interview Recs</p>
            <p className="text-[11px] uppercase tracking-[0.25em] text-ink-faint">
              From Chalchitra Talks · curated recommendations from long-form interviews
            </p>
            <p className="text-[10px] text-ink-faint mt-6 flex items-center justify-center gap-2.5">
              <span className="uppercase tracking-[0.25em]">&copy; 2026</span>
              <span aria-hidden="true">·</span>
              <span>Akash</span>
              <span aria-hidden="true">·</span>
              <a
                href="https://x.com/kxshmkxsh"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-ink transition-colors"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="w-2.5 h-2.5">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
                <span>@kxshmkxsh</span>
              </a>
            </p>
            <p className="text-[10px] text-ink-faint/80 mt-3 max-w-xl mx-auto leading-relaxed">
              Film &amp; TV artwork from{" "}
              <a
                href="https://www.themoviedb.org/"
                target="_blank"
                rel="noopener noreferrer"
                className="underline-offset-2 hover:text-ink hover:underline transition-colors"
              >
                TMDB
              </a>
              . This product uses the TMDB API but is not endorsed or certified by TMDB.
            </p>
          </div>
        </footer>

        {/* Mobile bottom tab nav */}
        <nav className="sm:hidden fixed bottom-0 left-0 right-0 z-50 bg-paper/95 backdrop-blur-md border-t border-rule pb-safe">
          <div className="grid grid-cols-3 max-w-md mx-auto">
            <NavLink
              to="/"
              end
              className={({ isActive }) => cn(
                "flex flex-col items-center justify-center gap-1 py-3 transition-colors",
                isActive ? "text-ink" : "text-ink-faint"
              )}
            >
              <Search className="w-5 h-5" />
              <span className="text-[10px] uppercase tracking-[0.18em] font-medium">Explore</span>
            </NavLink>
            <NavLink
              to="/guests"
              className={({ isActive }) => cn(
                "flex flex-col items-center justify-center gap-1 py-3 transition-colors",
                isActive ? "text-ink" : "text-ink-faint"
              )}
            >
              <Users className="w-5 h-5" />
              <span className="text-[10px] uppercase tracking-[0.18em] font-medium">Guests</span>
            </NavLink>
            <NavLink
              to="/insights"
              className={({ isActive }) => cn(
                "flex flex-col items-center justify-center gap-1 py-3 transition-colors",
                isActive ? "text-ink" : "text-ink-faint"
              )}
            >
              <BarChart3 className="w-5 h-5" />
              <span className="text-[10px] uppercase tracking-[0.18em] font-medium">Insights</span>
            </NavLink>
          </div>
        </nav>
      </div>
    </Router>
  );
}
