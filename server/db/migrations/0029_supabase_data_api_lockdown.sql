-- Supabase exposes the public schema through its Data API by default. Gigboy does not use
-- Supabase Auth or PostgREST for application data, so make that API deny access by default:
-- enable RLS with no anon/authenticated policies and revoke table grants where those roles exist.
-- The application still uses its direct PostgreSQL owner connection and existing server-side authorization.

ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bands" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "band_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "band_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "songs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "song_member_prefs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "song_revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "song_lists" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "setlists" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gigs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "gig_availability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calendar_feeds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hand_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "song_recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "band_chord_voicings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recording_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "trash_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "setlist_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "band_riders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "press_kits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "press_kit_images" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "press_kit_shares" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "band_logos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
  END IF;
END $$;
