"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import EpubReader from "./EpubReader";
import PdfReader from "./PdfReader";
import type { Locator } from "./shared";

interface B { id: number; title: string; author: string; format: string; words: number; progress: { locator: Locator; completed: number } | null }

/** Full-screen reading: EPUB or PDF, opened where you left off. */
export default function ReadPage() {
  const { id } = useParams<{ id: string }>()!;
  const [book, setBook] = useState<B | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/books/${id}`).then(async r => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "Couldn't open this book");
      return r.json();
    }).then(setBook).catch(e => setError(e.message));
  }, [id]);
  useEffect(() => { if (book) document.title = book.title; }, [book]);

  if (error) return <div className="page"><Link href="/library" className="back-link">← Library</Link><p>{error}</p></div>;
  if (!book) return <div className="loading" style={{ minHeight: "100vh" }}>Opening…</div>;
  // A finished book opens at the start again.
  const at = book.progress && !book.progress.completed ? book.progress.locator : null;
  return book.format === "pdf"
    ? <PdfReader book={book} initial={at} />
    : <EpubReader book={book} initial={at} />;
}
