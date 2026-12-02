declare module 'yt-search' {
  export interface YtSearchVideoResult {
    title: string;
    timestamp: string;
    url: string;
    views: number;
    author: { name: string };
  }
  export interface YtSearchResponse {
    videos: YtSearchVideoResult[];
  }
  export default function ytSearch(query: string): Promise<YtSearchResponse>;
}
