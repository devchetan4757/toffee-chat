import { Link } from "react-router-dom";
import { useAuthStore } from "../store/useAuthStore";
import { useLocation } from "react-router-dom";
import { useChatStore } from "../store/useChatStore";
import {
  LogOut,
  Settings,
  Image,
  MoreVertical,
  Home,
  Video,
  Music2,
  Search,
  ChevronUp,
  ChevronDown,
  X,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";

const Navbar = ({ autoPlay, setAutoPlay }) => {
  const { logout, isAuthenticated, authUser, otherUser } = useAuthStore();

  // FIX: prevent crash if undefined
  const {
    onlineUsers = [],
    searchMessages,
    searchImages,
    loadMessagesAround,
    returnToLatest,
  } = useChatStore();

  const location = useLocation();
  const isMusicPage = location.pathname === "/music";

  const handleLogout = async () => {
    try {
      window.location.replace("/login");
      await logout();
    } catch (err) {
      console.log(err);
    }
  };


  // ✅ NEW PFP SYSTEM (Cloudinary from backend)
  const pfp = authUser?.pfp;
  
  // if you still need online indicator logic
const otherOn =
  otherUser?.role && onlineUsers.includes(otherUser.role);

  const menuIconClass = (active) =>
    `grid h-9 w-9 place-items-center rounded-xl transition-colors ${
      active
        ? "bg-primary/10 ring-1 ring-primary/20"
        : "hover:bg-base-200"
    }`;
  
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef(null);
  const searchRef = useRef(null);
  const searchInputRef = useRef(null);
  const [localAutoPlay, setLocalAutoPlay] = useState(autoPlay);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchMode, setSearchMode] = useState("messages");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1);
  const [hasMoreSearchResults, setHasMoreSearchResults] = useState(false);
  const [searchCursor, setSearchCursor] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [photoSearchFailed, setPhotoSearchFailed] = useState(false);

  useEffect(() => {
    setLocalAutoPlay(autoPlay);
  }, [autoPlay]);

  useEffect(() => {
    if (!searchOpen) return;

    searchInputRef.current?.focus();
    const handleOutsideClick = (event) => {
      if (searchRef.current && !searchRef.current.contains(event.target)) {
        setSearchOpen(false);
      }
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") setSearchOpen(false);
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [searchOpen]);

  const handleAutoToggle = () => {
    if (isMusicPage) return;
    setLocalAutoPlay((prev) => !prev);
    setAutoPlay((prev) => !prev);
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, []);

  const showSearchResult = async (index, results = searchResults) => {
    const result = results[index];
    if (!result) return;

    searchInputRef.current?.blur();
    setIsSearching(true);
    try {
      if (await loadMessagesAround(result._id)) {
        setActiveSearchIndex(index);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearchSubmit = async (event) => {
    event.preventDefault();
    const query = searchQuery.trim();
    if (!query || isSearching) return;

    setIsSearching(true);
    setSearchResults([]);
    setActiveSearchIndex(-1);
    setHasMoreSearchResults(false);
    setSearchCursor(null);

    try {
      const page = await searchMessages(query);
      if (!page) return;

      const results = page.messages || [];
      setSearchResults(results);
      setHasMoreSearchResults(page.hasMore);
      setSearchCursor(page.nextCursor || null);

      if (results.length) {
        await showSearchResult(0, results);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const showNewerSearchResult = () => {
    if (activeSearchIndex > 0) {
      showSearchResult(activeSearchIndex - 1);
    }
  };

  const showOlderSearchResult = async () => {
    if (activeSearchIndex + 1 < searchResults.length) {
      await showSearchResult(activeSearchIndex + 1);
      return;
    }

    if (!hasMoreSearchResults || !searchCursor || isSearching) return;

    setIsSearching(true);
    try {
      const page = await searchMessages(
        searchQuery.trim(),
        searchCursor
      );
      if (!page) return;

      const results = [...searchResults, ...(page.messages || [])];
      setSearchResults(results);
      setHasMoreSearchResults(page.hasMore);
      setSearchCursor(page.nextCursor || null);
      if (results.length > searchResults.length) {
        await showSearchResult(searchResults.length, results);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearchModeChange = async (mode) => {
    if (mode === searchMode || isSearching) return;

    setSearchMode(mode);
    setSearchResults([]);
    setActiveSearchIndex(-1);
    setHasMoreSearchResults(false);
    setSearchCursor(null);
    setPhotoSearchFailed(false);

    if (mode !== "photos") return;

    setIsSearching(true);
    try {
      const page = await searchImages();
      if (!page) {
        setPhotoSearchFailed(true);
        return;
      }

      setSearchResults(page.messages || []);
      setHasMoreSearchResults(page.hasMore);
      setSearchCursor(page.nextCursor || null);
    } finally {
      setIsSearching(false);
    }
  };

  const loadMorePhotos = async () => {
    if (!hasMoreSearchResults || !searchCursor || isSearching) return;

    setIsSearching(true);
    setPhotoSearchFailed(false);
    try {
      const page = await searchImages(searchCursor);
      if (!page) {
        setPhotoSearchFailed(true);
        return;
      }

      setSearchResults((results) => [
        ...results,
        ...(page.messages || []),
      ]);
      setHasMoreSearchResults(page.hasMore);
      setSearchCursor(page.nextCursor || null);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearchInputChange = (event) => {
    const query = event.target.value;
    setSearchQuery(query);

    if (query.trim()) return;

    setSearchResults([]);
    setActiveSearchIndex(-1);
    setHasMoreSearchResults(false);
    setSearchCursor(null);

    returnToLatest();
  };

  const handleCloseSearch = () => {
    if (searchResults.length > 0) returnToLatest();
    setSearchOpen(false);
  };

  return (
    <header className="fixed top-0 z-40 w-full border-b border-base-300/80 bg-base-100/95 shadow-sm backdrop-blur-md">
      <div className="container mx-auto h-16 px-3 sm:px-4">
        <div className="flex items-center justify-between h-full">

          {/* LEFT */}
          <div className="flex items-center gap-8">
            <Link
              to="/"
              className="flex items-center gap-2.5 transition-opacity hover:opacity-80"
            >
              <img
                src={pfp || "/default.png"}
                alt="logo"
                className="h-10 w-10 rounded-full border border-base-300 object-cover"
              />
              <h2 className="text-base font-semibold tracking-tight text-base-content">You</h2>
            </Link>
          </div>

          {/* MUSIC TOGGLE */}
          <div className="flex items-center gap-2 rounded-full border border-base-300/70 bg-base-200/70 px-3 py-1 shadow-sm">
            <span
              className={`hidden text-xs font-semibold transition-colors sm:inline ${
                localAutoPlay
                  ? "text-primary"
                  : "text-base-content/70"
              }`}
            >
              Music
            </span>

            <div className="relative flex items-center">
              <input
                type="checkbox"
                className={`toggle toggle-primary toggle-sm transition-colors duration-200 ${
                  isMusicPage ? "opacity-40 cursor-not-allowed" : ""
                }`}
                checked={localAutoPlay}
                onChange={handleAutoToggle}
                disabled={isMusicPage}
              />

              {isMusicPage && (
                <div className="absolute -top-1 -right-2 text-xs">🔒</div>
              )}
            </div>
          </div>

          {/* RIGHT */}
          <div className="flex items-center gap-1 sm:gap-2">
            {isAuthenticated && (
              <>
                {otherUser && (
                  <div className="rounded-full border border-base-300/70 bg-base-200/70 p-1">
                    <div className="relative">
                      <img
                        src={otherUser.pfp}
                        alt="Other user"
                        className={`h-8 w-8 rounded-full object-cover ${
                          otherOn ? "grayscale-0" : "grayscale"
                        }`}
                      />
                      <span
                        className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-base-100 ${
                          otherOn ? "bg-success" : "bg-base-300"
                        }`}
                        aria-label={otherOn ? "Online" : "Offline"}
                      />
                    </div>
                  </div>
                )}
                {location.pathname === "/home" && (
                  <div ref={searchRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setSearchOpen((value) => !value)}
                      className="btn btn-sm btn-ghost btn-circle border border-base-300/70"
                      aria-label="Search chat messages"
                      aria-expanded={searchOpen}
                    >
                      <Search className="w-5 h-5" />
                    </button>

                    {searchOpen && (
                      <div className="fixed right-2 top-[4.5rem] z-50 w-[calc(100vw-1rem)] max-w-sm rounded-box border border-base-300 bg-base-100 p-3 shadow-xl md:absolute md:right-0 md:top-full md:mt-2 md:w-96 md:max-w-none">
                        <form
                          onSubmit={handleSearchSubmit}
                          className="flex items-center gap-2"
                          role="search"
                          aria-label="Search chat messages"
                        >
                          {searchMode === "messages" && (
                            <>
                              <input
                                ref={searchInputRef}
                                value={searchQuery}
                                onChange={handleSearchInputChange}
                                className="input input-sm input-bordered min-w-0 flex-1"
                                placeholder="Search messages"
                                maxLength={100}
                              />
                              <button
                                type="submit"
                                className="btn btn-sm btn-primary"
                                disabled={isSearching || !searchQuery.trim()}
                                aria-label="Search"
                              >
                                {isSearching ? (
                                  <span className="loading loading-spinner loading-xs" />
                                ) : (
                                  <Search className="h-4 w-4" />
                                )}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={handleCloseSearch}
                            className="btn btn-sm btn-ghost btn-circle"
                            aria-label="Close search"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </form>

                        <div className="mt-3 flex gap-2 border-b border-base-300 pb-2">
                          {[
                            { id: "messages", label: "Messages", Icon: Search },
                            { id: "photos", label: "Photos", Icon: Image },
                          ].map(({ id, label, Icon }) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => handleSearchModeChange(id)}
                              disabled={isSearching}
                              aria-pressed={searchMode === id}
                              className={`btn btn-xs ${
                                searchMode === id ? "btn-primary" : "btn-ghost"
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                              {label}
                            </button>
                          ))}
                        </div>

                        {searchMode === "photos" ? (
                          <>
                            {searchResults.length > 0 && (
                              <div className="mt-3 grid max-h-72 grid-cols-4 gap-2 overflow-y-auto">
                                {searchResults.map((result, index) => (
                                  <button
                                    key={result._id}
                                    type="button"
                                    onClick={() => showSearchResult(index)}
                                    disabled={isSearching}
                                    aria-label={`Open photo from ${new Date(result.createdAt).toLocaleDateString()}`}
                                    className={`overflow-hidden rounded-lg border border-base-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
                                      activeSearchIndex === index
                                        ? "ring-2 ring-primary"
                                        : ""
                                    }`}
                                  >
                                    <img
                                      src={result.image}
                                      alt=""
                                      loading="lazy"
                                      className="aspect-square w-full object-cover"
                                    />
                                  </button>
                                ))}
                              </div>
                            )}
                            {hasMoreSearchResults && (
                              <button
                                type="button"
                                onClick={loadMorePhotos}
                                disabled={isSearching}
                                className="btn btn-sm btn-ghost mt-2 w-full"
                              >
                                {isSearching ? (
                                  <span className="loading loading-spinner loading-xs" />
                                ) : (
                                  "Load more photos"
                                )}
                              </button>
                            )}
                            {!isSearching && searchResults.length === 0 && (
                              <p className="mt-3 text-sm opacity-70">
                                {photoSearchFailed
                                  ? "Couldn't load photos."
                                  : "No shared photos yet"}
                              </p>
                            )}
                          </>
                        ) : searchResults.length > 0 && activeSearchIndex >= 0 ? (
                          <div className="mt-3 flex items-center gap-2">
                            <p className="min-w-0 flex-1 text-sm line-clamp-2 break-words">
                              {searchResults[activeSearchIndex]?.text}
                            </p>
                            <span
                              className={`badge badge-xs shrink-0 ${
                                searchResults[activeSearchIndex]?.matchType === "exact"
                                  ? "badge-primary"
                                  : "badge-ghost"
                              }`}
                            >
                              {searchResults[activeSearchIndex]?.matchType === "exact"
                                ? "Exact"
                                : "Contains"}
                            </span>
                            <span className="shrink-0 text-xs opacity-70">
                              {activeSearchIndex + 1}/{searchResults.length}
                              {hasMoreSearchResults ? "+" : ""}
                            </span>
                            <button
                              type="button"
                              onClick={showNewerSearchResult}
                              className="btn btn-xs btn-ghost btn-circle"
                              disabled={isSearching || activeSearchIndex === 0}
                              aria-label="Newer matching message"
                            >
                              <ChevronUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={showOlderSearchResult}
                              className="btn btn-xs btn-ghost btn-circle"
                              disabled={
                                isSearching ||
                                (!hasMoreSearchResults &&
                                  activeSearchIndex >= searchResults.length - 1)
                              }
                              aria-label="Older matching message"
                            >
                              <ChevronDown className="h-4 w-4" />
                            </button>
                          </div>
                        ) : (
                          !isSearching &&
                          searchQuery.trim() && (
                            <p className="mt-3 text-sm opacity-70">
                              No matching messages
                            </p>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
                {/* DROPDOWN */}
                <div ref={dropdownRef} className="relative">
                  <button
                    onClick={() => setOpen((prev) => !prev)}
                    className="btn btn-sm btn-ghost btn-circle border border-base-300/70"
                    aria-label="Open menu"
                    aria-expanded={open}
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>

                  {open && (
                    <div className="absolute right-0 z-50 mt-2 grid w-32 max-w-[calc(100vw-1.5rem)] grid-cols-3 gap-1 rounded-2xl border border-base-300 bg-base-100 p-1.5 shadow-xl">
                      <Link
                        to="/"
                        onClick={() => setOpen(false)}
                        className={`${menuIconClass(location.pathname === "/")} text-primary`}
                        aria-label="Home"
                        title="Home"
                      >
                        <Home className="h-5 w-5" />
                      </Link>

                      <Link
                        to="/gallery?section=photo"
                        onClick={() => setOpen(false)}
                        className={`${menuIconClass(location.pathname === "/gallery" && location.search.includes("photo"))} text-secondary`}
                        aria-label="Photos"
                        title="Photos"
                      >
                        <Image className="h-5 w-5" />
                      </Link>

                      <Link
                        to="/gallery?section=video"
                        onClick={() => setOpen(false)}
                        className={`${menuIconClass(location.pathname === "/gallery" && location.search.includes("video"))} text-accent`}
                        aria-label="Videos"
                        title="Videos"
                      >
                        <Video className="h-5 w-5" />
                      </Link>

                      <Link
                        to="/music"
                        onClick={() => setOpen(false)}
                        className={`${menuIconClass(location.pathname === "/music")} text-info`}
                        aria-label="Music"
                        title="Music"
                      >
                        <Music2 className="h-5 w-5" />
                      </Link>

                      <Link
                        to="/settings"
                        onClick={() => setOpen(false)}
                        className={`${menuIconClass(location.pathname === "/settings")} text-warning`}
                        aria-label="Settings"
                        title="Settings"
                      >
                        <Settings className="h-5 w-5" />
                      </Link>

                      <button
                        onClick={() => {
                          setOpen(false);
                          handleLogout();
                        }}
                        className="grid h-9 w-9 place-items-center rounded-xl text-error transition-colors hover:bg-error/10"
                        aria-label="Log out"
                        title="Log out"
                      >
                        <LogOut className="h-5 w-5" />
                      </button>

                    </div>
                  )}
                </div>
              </>
            )}
          </div>

        </div>
      </div>
    </header>
  );
};

export default Navbar;
