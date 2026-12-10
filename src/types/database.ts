export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Table<Row, Insert = Partial<Row>, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type Profile = {
  id: string;
  display_name: string;
  avatar_path: string | null;
  username: string | null;
  bio: string;
  created_at: string;
};

export type Post = {
  id: string;
  user_id: string;
  caption: string;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  like_count: number;
  post_type: "photo" | "reel";
  spotted_user_id: string | null;
  created_at: string;
};

export type PostMedia = {
  id: string;
  post_id: string;
  storage_path: string;
  position: number;
  bucket_id: string;
  content_type: string;
};

export type Story = {
  id: string;
  user_id: string;
  storage_path: string;
  bucket_id: string;
  content_type: string;
  caption: string;
  created_at: string;
  expires_at: string;
};

export type Highlight = {
  id: string;
  user_id: string;
  title: string;
  cover_path: string | null;
  created_at: string;
};

export type HighlightItem = {
  id: string;
  highlight_id: string;
  story_id: string | null;
  storage_path: string;
  bucket_id: string;
  position: number;
};
export type StoryView = { id: string; story_id: string; user_id: string; viewed_at: string };
export type StoryReaction = { id: string; story_id: string; user_id: string; emoji: string; created_at: string };
export type StoryReply = { id: string; story_id: string; user_id: string; body: string; created_at: string };
export type CoupleSettings = { id: boolean; cover_path: string | null; updated_by: string | null; updated_at: string };
export type Comment = {
  id: string;
  post_id: string;
  user_id: string;
  body: string;
  is_pinned: boolean;
  created_at: string;
};
export type Like = { id: string; post_id: string; user_id: string; created_at: string };
export type Message = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  message_type: "text" | "media" | "heartbeat" | "coupon";
  media_path: string | null;
  media_content_type: string | null;
  reply_to: string | null;
  coupon_title: string | null;
  coupon_status: "available" | "redeemed" | null;
  read_at: string | null;
  created_at: string;
};
export type HeartbeatEvent = { id: string; sender_id: string; recipient_id: string; created_at: string };
export type WishlistPin = {
  id: string;
  user_id: string;
  title: string;
  location_name: string;
  latitude: number;
  longitude: number;
  created_at: string;
};
export type CouplePlan = {
  id: string;
  user_id: string;
  title: string;
  details: string;
  category: "task" | "date" | "trip" | "surprise" | "bucket_list";
  scheduled_for: string | null;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  image_path: string | null;
  is_completed: boolean;
  created_at: string;
};
export type Notification = {
  id: string;
  recipient_id: string;
  actor_id: string;
  type: "like" | "comment" | "post" | "story" | "story_reply" | "trip_pin" | "plan" | "coupon";
  entity_id: string | null;
  route: string;
  message: string;
  occurrence_count: number;
  created_at: string;
  read_at: string | null;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile, Pick<Profile, "id" | "display_name"> & Partial<Pick<Profile, "avatar_path" | "username" | "bio">>>;
      couple_settings: Table<CoupleSettings, Partial<Pick<CoupleSettings, "id" | "cover_path" | "updated_by">>>;
      couple_members: Table<{ id: string; slot: number; created_at: string }, { id: string; slot: number }>;
      posts: Table<Post, Pick<Post, "user_id"> & Partial<Omit<Post, "id" | "created_at" | "user_id" | "like_count">>>;
      post_media: Table<PostMedia, Pick<PostMedia, "post_id" | "storage_path" | "position"> & Partial<Pick<PostMedia, "bucket_id" | "content_type">>>;
      stories: Table<Story, Pick<Story, "user_id" | "storage_path"> & Partial<Pick<Story, "caption" | "expires_at" | "bucket_id" | "content_type">>>;
      highlights: Table<Highlight, Pick<Highlight, "user_id" | "title"> & Partial<Pick<Highlight, "cover_path">>>;
      highlight_items: Table<HighlightItem, Pick<HighlightItem, "highlight_id" | "storage_path"> & Partial<Pick<HighlightItem, "story_id" | "position" | "bucket_id">>>;
      story_views: Table<StoryView, Pick<StoryView, "story_id" | "user_id">>;
      story_reactions: Table<StoryReaction, Pick<StoryReaction, "story_id" | "user_id" | "emoji">>;
      story_replies: Table<StoryReply, Pick<StoryReply, "story_id" | "user_id" | "body">>;
      comments: Table<
        Comment,
        Pick<Comment, "post_id" | "user_id" | "body">,
        Pick<Comment, "is_pinned">
      >;
      likes: Table<Like, Pick<Like, "post_id" | "user_id">>;
      messages: Table<Message, Pick<Message, "sender_id" | "recipient_id"> & Partial<Omit<Message, "id" | "sender_id" | "recipient_id" | "created_at" | "read_at">>, Partial<Pick<Message, "read_at" | "coupon_status">>>;
      heartbeat_events: Table<HeartbeatEvent, Pick<HeartbeatEvent, "sender_id" | "recipient_id">>;
      wishlist_pins: Table<WishlistPin, Pick<WishlistPin, "user_id" | "title" | "location_name" | "latitude" | "longitude">>;
      couple_plans: Table<
        CouplePlan,
        Pick<CouplePlan, "user_id" | "title"> & Partial<Omit<CouplePlan, "id" | "created_at" | "user_id" | "title">>
      >;
      notifications: Table<
        Notification,
        Pick<Notification, "recipient_id" | "actor_id" | "type" | "route" | "message"> & Partial<Pick<Notification, "entity_id" | "occurrence_count">>,
        Pick<Notification, "read_at">
      >;
    };
    Views: { [_ in never]: never };
    Functions: { [_ in never]: never };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

