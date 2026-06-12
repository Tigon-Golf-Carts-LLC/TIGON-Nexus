import { useState } from "react";
import { Link } from "wouter";

export default function Home() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-background">
      <h1 className="text-4xl font-bold mb-4">Command Center</h1>
      <p className="text-muted-foreground mb-8">Mission control for Tigon Golf Carts</p>
      <Link href="/sign-in" className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-8 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90">
        Sign In
      </Link>
    </div>
  );
}
