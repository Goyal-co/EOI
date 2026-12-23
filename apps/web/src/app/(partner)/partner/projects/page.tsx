"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ProjectCard, CardSkeleton, EmptyState, PageHeader } from "@goyal/ui";
import { usePartnerProjects } from "@/lib/hooks";
import { SubmitEOIModal } from "@/components/submit-eoi-modal";
import { PunchLeadModal } from "@/components/punch-lead-modal";

interface Project {
  id: string;
  name: string;
  location: string;
  startingPrice: number;
  eoiStatus: string;
  eoiFormFiller?: "CUSTOMER" | "CP";
  tags?: string[];
  bannerUrl?: string;
  myLeads: number;
}

export default function PartnerProjectsPage() {
  const router = useRouter();
  const { data, isLoading, error, isError } = usePartnerProjects();
  const projects = (data as Project[] | undefined) || [];
  const [eoiModal, setEoiModal] = useState<{
    open: boolean;
    projectId: string;
    projectName: string;
    eoiFormFiller?: "CUSTOMER" | "CP";
  }>({ open: false, projectId: "", projectName: "" });
  const [punchModal, setPunchModal] = useState({ open: false, projectId: "", projectName: "" });
  const [mapSeed, setMapSeed] = useState<{
    customerName: string;
    mobile: string;
    email: string;
    configuration?: string;
    fosName?: string;
    budget?: string;
    city?: string;
    notes?: string;
  } | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Browse projects assigned to you"
      />

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => <CardSkeleton key={i} />)}
        </div>
      ) : isError ? (
        <EmptyState
          title="Could not load projects"
          description={error instanceof Error ? error.message : "Refresh the page and try again. If it keeps failing, sign in again."}
        />
      ) : projects.length === 0 ? (
        <EmptyState title="No projects assigned" description="Ask admin to assign projects to your partner account, then refresh this page." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              name={project.name}
              location={project.location}
              imageUrl={project.bannerUrl}
              startingPrice={project.startingPrice}
              eoiStatus={project.eoiStatus}
              tags={project.tags}
              totalLeads={project.myLeads}
              onViewDetails={() => {
                if (!project.id) return;
                router.push(`/partner/projects/${encodeURIComponent(project.id)}?projectId=${encodeURIComponent(project.id)}`);
              }}
              onSubmitEOI={project.eoiStatus === "OPEN" ? () => setEoiModal({
                open: true,
                projectId: project.id,
                projectName: project.name,
                eoiFormFiller: project.eoiFormFiller,
              }) : undefined}
              onPunchLead={project.eoiStatus !== "OPEN" ? () => setPunchModal({ open: true, projectId: project.id, projectName: project.name }) : undefined}
            />
          ))}
        </div>
      )}

      <SubmitEOIModal
        open={eoiModal.open}
        onOpenChange={(open) => {
          setEoiModal((prev) => ({ ...prev, open }));
          if (!open) setMapSeed(null);
        }}
        projectId={eoiModal.projectId}
        projectName={eoiModal.projectName}
        eoiFormFiller={eoiModal.eoiFormFiller}
        initialLead={mapSeed || undefined}
        onMapToProject={(project, seed) => {
          setMapSeed(seed);
          setEoiModal({ open: false, projectId: "", projectName: "" });
          if (project.action === "EOI") {
            setEoiModal({ open: true, projectId: project.id, projectName: project.name, eoiFormFiller: project.eoiFormFiller || undefined });
          } else {
            setPunchModal({ open: true, projectId: project.id, projectName: project.name });
          }
        }}
      />
      <PunchLeadModal
        open={punchModal.open}
        onOpenChange={(open) => {
          setPunchModal((prev) => ({ ...prev, open }));
          if (!open) setMapSeed(null);
        }}
        projectId={punchModal.projectId}
        projectName={punchModal.projectName}
        initialLead={mapSeed || undefined}
        onMapToProject={(project, seed) => {
          setMapSeed(seed);
          setPunchModal({ open: false, projectId: "", projectName: "" });
          if (project.action === "EOI") {
            setEoiModal({ open: true, projectId: project.id, projectName: project.name, eoiFormFiller: project.eoiFormFiller || undefined });
          } else {
            setPunchModal({ open: true, projectId: project.id, projectName: project.name });
          }
        }}
      />
    </div>
  );
}
