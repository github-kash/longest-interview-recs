import React, { useEffect, useState } from "react";
import { getMentionsNormalized, updateMentionStatus, deleteMention } from "../lib/firestore";
import { ingest } from "../lib/ingest";
import { initFirebase } from "../firebase";
import { GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged, type User } from "firebase/auth";
import { Check, Trash2, ExternalLink, AlertCircle, Plus, Loader2, LogIn, LogOut } from "lucide-react";

type IngestState = {
  videoId: string;
  guestName: string;
  status: "idle" | "running" | "done" | "error";
  message: string;
};

export default function AdminDashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [mentions, setMentions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "pending" | "reviewed">("pending");
  const [ingestState, setIngestState] = useState<IngestState>({
    videoId: "",
    guestName: "",
    status: "idle",
    message: "",
  });

  useEffect(() => {
    initFirebase().then(({ auth }) => {
      if (!auth) { setAuthLoading(false); return; }
      const unsub = onAuthStateChanged(auth, (u) => {
        setUser(u);
        setAuthLoading(false);
      });
      return unsub;
    });
  }, []);

  const handleSignIn = async () => {
    const { auth } = await initFirebase();
    if (!auth) return;
    await signInWithPopup(auth, new GoogleAuthProvider());
  };

  const handleSignOut = async () => {
    const { auth } = await initFirebase();
    if (!auth) return;
    await signOut(auth);
  };

  const loadMentions = async () => {
    setLoading(true);
    const data = await getMentionsNormalized();
    setMentions(data);
    setLoading(false);
  };

  useEffect(() => {
    loadMentions();
  }, []);

  const handleApprove = async (id: string) => {
    await updateMentionStatus(id, true);
    setMentions(prev => prev.map(m => m.id === id ? { ...m, isReviewed: true } : m));
  };

  const handleDelete = async (id: string) => {
    if (window.confirm("Are you sure you want to delete this mention?")) {
      await deleteMention(id);
      setMentions(prev => prev.filter(m => m.id !== id));
    }
  };

  const handleIngestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingestState.videoId.trim() || !ingestState.guestName.trim()) return;
    setIngestState(prev => ({ ...prev, status: "running", message: "Starting…" }));
    try {
      await ingest(
        ingestState.videoId.trim(),
        ingestState.guestName.trim(),
        msg => setIngestState(prev => ({ ...prev, message: msg }))
      );
      setIngestState(prev => ({ ...prev, status: "done" }));
      loadMentions();
    } catch (err: any) {
      setIngestState(prev => ({ ...prev, status: "error", message: err?.message ?? "Unknown error" }));
    }
  };

  const filteredMentions = mentions.filter(m => {
    if (filter === "all") return true;
    if (filter === "pending") return !m.isReviewed;
    if (filter === "reviewed") return m.isReviewed;
    return true;
  });

  if (authLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-12 text-center max-w-sm w-full">
          <h2 className="text-xl font-bold text-gray-900 mb-2">Admin Access</h2>
          <p className="text-sm text-gray-500 mb-6">Sign in with your Google account to manage recommendations.</p>
          <button
            onClick={handleSignIn}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white text-sm font-bold rounded-lg hover:bg-blue-700 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">

      {/* Ingest Form */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm mb-8 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100">
          <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-600" />
            Add New Episode
          </h2>
        </div>
        <form onSubmit={handleIngestSubmit} className="px-6 py-5 flex flex-col sm:flex-row gap-3 items-end">
          <div className="flex-1">
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">YouTube URL</label>
            <input
              type="text"
              placeholder="e.g. https://youtube.com/watch?v=..."
              value={ingestState.videoId}
              onChange={e => setIngestState(prev => ({ ...prev, videoId: e.target.value }))}
              disabled={ingestState.status === "pending" || ingestState.status === "running"}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400"
            />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Guest / Artist Name</label>
            <input
              type="text"
              placeholder="e.g. Anurag Kashyap"
              value={ingestState.guestName}
              onChange={e => setIngestState(prev => ({ ...prev, guestName: e.target.value }))}
              disabled={ingestState.status === "pending" || ingestState.status === "running"}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50 disabled:text-gray-400"
            />
          </div>
          <button
            type="submit"
            disabled={ingestState.status === "pending" || ingestState.status === "running" || !ingestState.videoId.trim() || !ingestState.guestName.trim()}
            className="px-5 py-2 bg-blue-600 text-white text-sm font-bold rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 whitespace-nowrap"
          >
            {(ingestState.status === "pending" || ingestState.status === "running") ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> Processing…</>
            ) : "Extract Recs"}
          </button>
        </form>
        {ingestState.message && (
          <div className={`px-6 py-3 text-sm border-t ${
            ingestState.status === "done" ? "bg-green-50 text-green-700 border-green-100" :
            ingestState.status === "error" ? "bg-red-50 text-red-700 border-red-100" :
            "bg-blue-50 text-blue-700 border-blue-100"
          }`}>
            {ingestState.message}
            {ingestState.status === "done" && (
              <button
                onClick={() => setIngestState({ videoId: "", guestName: "", status: "idle", message: "" })}
                className="ml-3 underline text-xs font-bold"
              >
                Add another
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Admin Dashboard</h1>
          <p className="text-gray-600">Signed in as <span className="font-medium">{user.email}</span></p>
        </div>
        <button
          onClick={handleSignOut}
          className="inline-flex items-center gap-2 px-3 py-1.5 text-sm text-gray-500 hover:text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
        
        <div className="flex bg-white rounded-lg border border-gray-200 p-1">
          {(["pending", "reviewed", "all"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-2 rounded-md text-sm font-bold uppercase tracking-wider transition-all ${
                filter === f 
                  ? "bg-blue-600 text-white shadow-sm" 
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {filteredMentions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-12 text-center">
          <AlertCircle className="w-12 h-12 text-gray-300 mx-auto mb-4" />
          <h3 className="text-lg font-bold text-gray-900">No mentions found</h3>
          <p className="text-gray-500">There are no recommendations matching your current filter.</p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-sm">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-widest">Work</th>
                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-widest">Guest</th>
                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-widest">Confidence</th>
                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-widest">Status</th>
                <th className="px-6 py-4 text-right text-xs font-bold text-gray-500 uppercase tracking-widest">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {filteredMentions.map((m) => (
                <tr key={m.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-gray-900">{m.work?.title}</span>
                      <span className="text-xs text-gray-500 uppercase">{m.work?.mediaType}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className="text-sm text-gray-700">{m.guest?.name}</span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <div className="w-16 bg-gray-100 rounded-full h-1.5 overflow-hidden">
                        <div 
                          className={`h-full rounded-full ${
                            m.confidence > 0.8 ? "bg-green-500" : m.confidence > 0.5 ? "bg-yellow-500" : "bg-red-500"
                          }`}
                          style={{ width: `${m.confidence * 100}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono font-bold text-gray-500">
                        {Math.round(m.confidence * 100)}%
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    {m.isReviewed ? (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-green-100 text-green-800 uppercase tracking-tighter">
                        Reviewed
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-yellow-100 text-yellow-800 uppercase tracking-tighter">
                        Pending
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-right space-x-2">
                    {!m.isReviewed && (
                      <button
                        onClick={() => handleApprove(m.id)}
                        className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                        title="Approve"
                      >
                        <Check className="w-5 h-5" />
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(m.id)}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                    <a
                      href={`https://youtube.com/watch?v=${m.episode?.youtubeId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors inline-block"
                      title="View Source"
                    >
                      <ExternalLink className="w-5 h-5" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
