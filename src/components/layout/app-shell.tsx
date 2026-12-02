import { AppSidebar } from "@/components/layout/app-sidebar";
import { AppHeader } from "@/components/layout/app-header";
import { MobileBottomNav } from "@/components/layout/mobile-bottom-nav";
import { GlobalCreateHost } from "@/features/create/components/global-create-host";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <AppSidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppHeader />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-24 pt-5 lg:px-8 lg:pb-8">
          <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
            {children}
          </div>
        </main>
      </div>
      <MobileBottomNav />
      <GlobalCreateHost />
    </div>
  );
}
