import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clientRequest, type Client } from "./CareClients";

export default function StaffDashboard() {
  const { user } = useAuth();
  const { data: clients, isLoading, isError, refetch } = useQuery({
    queryKey: ["staff-dashboard-clients", user?.id],
    queryFn: () => clientRequest<Client[]>(""),
    enabled: !!user,
  });

  return <div className="space-y-6">
    <div>
      <h1 className="text-2xl font-bold">Carer dashboard</h1>
      <p className="text-sm text-muted-foreground">View care plans for the clients assigned to you.</p>
    </div>
    <section className="rounded-lg border bg-card" aria-labelledby="assigned-clients-heading">
      <h2 id="assigned-clients-heading" className="p-5 font-semibold border-b">Your assigned clients</h2>
      {isLoading ? <div className="p-5 space-y-3" role="status" aria-label="Loading assigned clients">
        <Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" />
      </div> : isError ? <div className="p-5 space-y-3">
        <p role="alert" className="text-sm text-destructive">Unable to load your assigned clients. Please try again.</p>
        <Button variant="outline" onClick={() => void refetch()}>Try again</Button>
      </div> : clients?.length ? <div className="divide-y">
        {clients.map((client) => <Link key={client.id} href={`/clients/${client.id}`} className="flex flex-wrap justify-between gap-2 p-5 hover:bg-muted/50">
          <span className="font-medium">{client.name}</span>
          <span className="text-muted-foreground">{client.reference}</span>
        </Link>)}
      </div> : <p className="p-5 text-sm text-muted-foreground">No clients are assigned to you yet. Contact your manager if you need access to a care plan.</p>}
    </section>
    <div className="flex flex-wrap gap-2">
      <Button asChild><Link href="/staff-portal" data-testid="link-dashboard-staff-portal">Open my staff portal</Link></Button>
      <Button asChild variant="outline"><Link href="/clients">View client care plans</Link></Button>
    </div>
  </div>;
}