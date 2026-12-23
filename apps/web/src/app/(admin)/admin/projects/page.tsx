"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import {
  DataTable, StatusBadge, Button, Modal, Input, Select, Textarea, useToast, PageHeader, FormField, FileUpload,
} from "@goyal/ui";
import type { UploadedFile } from "@goyal/ui";
import { Plus, Pencil, Trash2, X, FolderOpen, Search } from "lucide-react";
import Link from "next/link";
import { useAdminProjects } from "@/lib/hooks";
import { useAdminRole } from "@/lib/use-admin-role";
import {
  PROJECT_BANNER_HEIGHT,
  PROJECT_BANNER_WIDTH,
  PROJECT_LOCATION_HEIGHT,
  PROJECT_LOCATION_WIDTH,
  type DocumentType,
} from "@goyal/types";
import { uploadViaPresign } from "@/lib/uploads/client-upload";
import { CUSTOMER_DOCUMENT_LABELS, CUSTOMER_EOI_DOCUMENT_TYPES } from "@/lib/required-documents";

const DRAFT_ADD_KEY = "goyal-admin-project-draft-add";
const draftEditKey = (id: string) => `goyal-admin-project-draft-edit:${id}`;
const assetsContextKey = (id: string) => `goyal-admin-assets-context:${id}`;
const galleryQueueKey = (id: string) => `goyal-admin-gallery-queue:${id}`;
const TWENTY_MB = 20 * 1024 * 1024;

interface Project {
  id: string;
  name: string;
  location: string;
  tags?: string[];
  status: string;
  eoiStatus: string;
  eoiFormFiller?: string;
  startingPrice: number;
  possessionDate: string;
  eoiCount: number;
  activeCPs: number;
  closures: number;
  createdAt: string;
}

interface ProjectAsset {
  id: string;
  type: string;
  fileName: string;
  fileUrl: string;
  fileSize?: number;
}

interface ProjectForm {
  name: string;
  location: string;
  locationLink: string;
  startingPrice: string;
  possessionDate: string;
  description: string;
  eoiStatus: string;
  eoiFormFiller: string;
  status: string;
  tags: string[];
  tagInput: string;
  amenities: string[];
  amenityInput: string;
  faqs: Array<{ question: string; answer: string }>;
  unitPreferences: Array<{ label: string; budgetRanges: string[]; budgetInput: string }>;
  eoiRule: { minBudget: string; requiredDocuments: string[]; docInput: string };
}

const ASSET_TYPES: { type: DocumentType; label: string }[] = [
  { type: "BROCHURE", label: "Brochure" },
  { type: "FLOOR_PLAN", label: "Floor Plan" },
  { type: "COST_SHEET", label: "Cost Sheet" },
  { type: "GALLERY", label: "Gallery Image" },
  { type: "CREATIVE", label: "Creative" },
  { type: "WALKTHROUGH", label: "Walkthrough Video" },
  { type: "LOCATION", label: "Location Image (1920×1080 px)" },
  { type: "BANNER", label: "Banner (1920×600 px)" },
];

const PROJECT_TAG_SUGGESTIONS = [
  "New Launch",
  "Under Construction",
  "Ready to Move In",
] as const;

const emptyForm: ProjectForm = {
  name: "",
  location: "",
  locationLink: "",
  startingPrice: "",
  possessionDate: "",
  description: "",
  eoiStatus: "OPEN",
  eoiFormFiller: "CUSTOMER",
  status: "ACTIVE",
  tags: [],
  tagInput: "",
  amenities: [],
  amenityInput: "",
  faqs: [],
  unitPreferences: [],
  eoiRule: { minBudget: "", requiredDocuments: [], docInput: "" },
};

function loadDraft(key: string): ProjectForm | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProjectForm>;
    return {
      ...emptyForm,
      ...parsed,
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      tagInput: "",
      amenities: Array.isArray(parsed.amenities) ? parsed.amenities : [],
      amenityInput: "",
      faqs: Array.isArray(parsed.faqs) ? parsed.faqs : [],
      unitPreferences: Array.isArray(parsed.unitPreferences)
        ? parsed.unitPreferences.map((p) => ({
            label: p.label || "",
            budgetRanges: Array.isArray(p.budgetRanges) ? p.budgetRanges : [],
            budgetInput: "",
          }))
        : [],
      eoiRule: {
        minBudget: parsed.eoiRule?.minBudget ?? "",
        requiredDocuments: Array.isArray(parsed.eoiRule?.requiredDocuments)
          ? parsed.eoiRule.requiredDocuments
          : [],
        docInput: "",
      },
    };
  } catch {
    return null;
  }
}

function saveDraft(key: string, form: ProjectForm) {
  if (typeof window === "undefined") return;
  const { amenityInput, tagInput, eoiRule, ...persist } = form;
  localStorage.setItem(
    key,
    JSON.stringify({ ...persist, amenityInput: "", tagInput: "", eoiRule: { ...eoiRule, docInput: "" } }),
  );
}

function clearDraft(key: string) {
  if (typeof window === "undefined") return;
  localStorage.removeItem(key);
}

export default function AdminProjectsPage() {
  const { canDelete } = useAdminRole();
  const searchParams = useSearchParams();
  const { data, isLoading } = useAdminProjects();
  const allProjects = (data as Project[]) || [];
  const [projectSearch, setProjectSearch] = useState(searchParams.get("q") || "");
  const [eoiStatusFilter, setEoiStatusFilter] = useState(searchParams.get("eoiStatus") || "");
  const projectQuery = projectSearch.trim().toLowerCase();
  const projects = useMemo(() => {
    return allProjects.filter((project) => {
      if (eoiStatusFilter && project.eoiStatus !== eoiStatusFilter) return false;
      if (!projectQuery) return true;
      return [project.name, project.location, project.id, ...(project.tags || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(projectQuery);
    });
  }, [allProjects, projectQuery, eoiStatusFilter]);

  useEffect(() => {
    setProjectSearch(searchParams.get("q") || "");
    setEoiStatusFilter(searchParams.get("eoiStatus") || "");
  }, [searchParams]);
  const qc = useQueryClient();
  const { addToast } = useToast();

  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [assetsOpen, setAssetsOpen] = useState(false);
  const [selected, setSelected] = useState<Project | null>(null);
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [uploads, setUploads] = useState<Record<string, UploadedFile | null>>({});
  const [assetsResumeBanner, setAssetsResumeBanner] = useState<{ projectId: string; projectName: string } | null>(null);
  const [galleryQueueNames, setGalleryQueueNames] = useState<string[]>([]);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const activeDraftKey = editOpen && selected ? draftEditKey(selected.id) : addOpen ? DRAFT_ADD_KEY : null;

  useEffect(() => {
    if (!activeDraftKey || (!addOpen && !editOpen)) return;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => saveDraft(activeDraftKey, form), 500);
    return () => {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    };
  }, [form, activeDraftKey, addOpen, editOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    for (const project of projects) {
      const ctx = localStorage.getItem(assetsContextKey(project.id));
      if (ctx) {
        try {
          const parsed = JSON.parse(ctx) as { projectId: string; projectName: string };
          setAssetsResumeBanner({ projectId: parsed.projectId, projectName: parsed.projectName });
          break;
        } catch {
          /* ignore */
        }
      }
    }
  }, [projects]);

  const openAdd = useCallback(() => {
    const draft = loadDraft(DRAFT_ADD_KEY);
    setForm(draft ?? emptyForm);
    setSelected(null);
    setAddOpen(true);
    if (draft) {
      addToast({ type: "info", title: "Restored unsaved draft" });
    }
  }, [addToast]);

  const openEdit = async (project: Project) => {
    setSelected(project);
    setEditOpen(true);
    const draft = loadDraft(draftEditKey(project.id));
    if (draft) {
      setForm(draft);
      addToast({ type: "info", title: "Restored unsaved draft" });
      return;
    }
    try {
      const res = await fetch(`/api/admin/projects/${project.id}`);
      if (!res.ok) throw new Error("Failed to load project");
      const full = await res.json();
      const rule = full.eoiRules?.[0];
      setForm({
        name: full.name,
        location: full.location,
        locationLink: full.locationLink || "",
        startingPrice: String(full.startingPrice),
        possessionDate: full.possessionDate ? new Date(full.possessionDate).toISOString().split("T")[0] : "",
        description: full.description || "",
        eoiStatus: full.eoiStatus,
        eoiFormFiller: full.eoiFormFiller || "CUSTOMER",
        status: full.status,
        tags: full.tags || [],
        tagInput: "",
        amenities: full.amenities || [],
        amenityInput: "",
        faqs: (full.faqs as Array<{ question: string; answer: string }> | null) || [],
        unitPreferences: Array.isArray(full.unitPreferences)
          ? (full.unitPreferences as Array<{ label: string; budgetRanges: string[] }>).map((p) => ({
              label: p.label || "",
              budgetRanges: Array.isArray(p.budgetRanges) ? p.budgetRanges : [],
              budgetInput: "",
            }))
          : [],
        eoiRule: {
          minBudget: rule?.minBudget ? String(rule.minBudget) : "",
          requiredDocuments: rule?.requiredDocuments || [],
          docInput: "",
        },
      });
    } catch (e) {
      addToast({ type: "error", title: "Load failed", message: (e as Error).message });
      setEditOpen(false);
    }
  };

  const openedProjectId = useRef<string | null>(null);
  useEffect(() => {
    const id = searchParams.get("id");
    if (!id || openedProjectId.current === id) return;
    const match = allProjects.find((project) => project.id === id);
    if (!match) return;
    openedProjectId.current = id;
    void openEdit(match);
    // Open a deep-linked project once the list is available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, allProjects]);

  const openAssets = async (project: Project) => {
    setSelected(project);
    setAssetsOpen(true);
    setAssetsResumeBanner(null);
    localStorage.setItem(
      assetsContextKey(project.id),
      JSON.stringify({ projectId: project.id, projectName: project.name, openedAt: Date.now() })
    );
    try {
      const queueRaw = localStorage.getItem(galleryQueueKey(project.id));
      if (queueRaw) {
        const names = JSON.parse(queueRaw) as string[];
        setGalleryQueueNames(names);
      } else {
        setGalleryQueueNames([]);
      }
      const res = await fetch(`/api/admin/projects/${project.id}/assets`);
      if (!res.ok) throw new Error("Failed to load assets");
      setAssets(await res.json());
    } catch (e) {
      addToast({ type: "error", title: "Load failed", message: (e as Error).message });
      setAssetsOpen(false);
    }
  };

  const resumeAssets = (projectId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (project) openAssets(project);
  };

  const discardDraft = () => {
    if (activeDraftKey) clearDraft(activeDraftKey);
    if (editOpen && selected) {
      openEdit(selected);
    } else {
      setForm(emptyForm);
    }
    addToast({ type: "info", title: "Draft discarded" });
  };

  const openDelete = (project: Project) => {
    setSelected(project);
    setDeleteOpen(true);
  };

  const handleSave = async (isEdit: boolean) => {
    setSaving(true);
    try {
      const price = Number(form.startingPrice);
      if (!form.name.trim() || form.name.trim().length < 2) {
        throw new Error("Project name is required");
      }
      if (!form.location.trim() || form.location.trim().length < 2) {
        throw new Error("Location is required");
      }
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error("Price per sqft must be a positive number");
      }
      if (form.locationLink.trim()) {
        try {
          new URL(form.locationLink.trim());
        } catch {
          throw new Error("Location link must be a valid URL");
        }
      }

      const labeledPrefs = form.unitPreferences.filter((p) => p.label.trim());
      const prefMissingRanges = labeledPrefs.find((p) => p.budgetRanges.length === 0);
      if (prefMissingRanges) {
        throw new Error(`Add at least one budget range for unit "${prefMissingRanges.label.trim()}"`);
      }

      const payload = {
        name: form.name.trim(),
        location: form.location.trim(),
        locationLink: form.locationLink.trim() || undefined,
        startingPrice: price,
        possessionDate: form.possessionDate || undefined,
        description: form.description.trim() || undefined,
        eoiStatus: form.eoiStatus as "OPEN" | "CLOSED",
        eoiFormFiller: form.eoiFormFiller as "CUSTOMER" | "CP",
        status: form.status as "ACTIVE" | "INACTIVE" | "UPCOMING",
        tags: form.tags,
        amenities: form.amenities,
        faqs: form.faqs.filter((f) => f.question.trim() && f.answer.trim()),
        unitPreferences: labeledPrefs.map((p) => ({
          label: p.label.trim(),
          budgetRanges: p.budgetRanges,
        })),
        eoiRule: {
          minBudget: form.eoiRule.minBudget ? Number(form.eoiRule.minBudget) : undefined,
          requiredDocuments: form.eoiRule.requiredDocuments,
        },
      };

      const res = await fetch(isEdit ? `/api/admin/projects/${selected!.id}` : "/api/admin/projects", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Failed to save project");
      }

      await qc.invalidateQueries({ queryKey: ["admin", "projects"] });
      addToast({ type: "success", title: isEdit ? "Project updated" : "Project created" });
      if (isEdit && selected) clearDraft(draftEditKey(selected.id));
      else clearDraft(DRAFT_ADD_KEY);
      setAddOpen(false);
      setEditOpen(false);
      setForm(emptyForm);
      setSelected(null);
    } catch (e) {
      addToast({ type: "error", title: "Save failed", message: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/projects/${selected.id}`, { method: "DELETE" });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Failed to delete project");
      }
      await qc.invalidateQueries({ queryKey: ["admin", "projects"] });
      addToast({ type: "success", title: "Project deleted" });
      setDeleteOpen(false);
      setSelected(null);
    } catch (e) {
      addToast({ type: "error", title: "Delete failed", message: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const readImageDims = (file: File) =>
    new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read image dimensions"));
      };
      img.src = url;
    });

  const handleAssetUpload = async (type: DocumentType, file: File) => {
    if (!selected) return;

    let imageDims: { width: number; height: number } | undefined;

    if (type === "BANNER" || type === "LOCATION") {
      try {
        imageDims = await readImageDims(file);
        const expectedW = type === "BANNER" ? PROJECT_BANNER_WIDTH : PROJECT_LOCATION_WIDTH;
        const expectedH = type === "BANNER" ? PROJECT_BANNER_HEIGHT : PROJECT_LOCATION_HEIGHT;
        if (imageDims.width !== expectedW || imageDims.height !== expectedH) {
          addToast({
            type: "error",
            title: type === "BANNER" ? "Invalid banner size" : "Invalid location image size",
            message: `${type === "BANNER" ? "Banner" : "Location image"} must be exactly ${expectedW}×${expectedH}px (got ${imageDims.width}×${imageDims.height})`,
          });
          return;
        }
      } catch (e) {
        addToast({
          type: "error",
          title: type === "BANNER" ? "Banner check failed" : "Location image check failed",
          message: (e as Error).message,
        });
        return;
      }
    }

    if (type === "GALLERY") {
      setGalleryQueueNames((prev) => {
        const next = [...prev, file.name];
        localStorage.setItem(galleryQueueKey(selected.id), JSON.stringify(next));
        return next;
      });
    } else {
      setUploads((prev) => ({
        ...prev,
        [type]: { name: file.name, size: file.size, status: "uploading", progress: 0 },
      }));
    }

    try {
      const uploaded = await uploadViaPresign(file, type);

      const assetRes = await fetch(`/api/admin/projects/${selected.id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          fileName: uploaded.fileName,
          fileUrl: uploaded.fileUrl,
          fileSize: uploaded.fileSize,
          ...(imageDims ? { width: imageDims.width, height: imageDims.height } : {}),
        }),
      });
      if (!assetRes.ok) {
        const err = await assetRes.json().catch(() => null);
        throw new Error(err?.error || "Failed to save asset");
      }

      const asset = await assetRes.json();
      setAssets((prev) => [asset, ...prev]);

      if (type === "GALLERY") {
        setGalleryQueueNames((prev) => {
          const next = prev.filter((n) => n !== file.name);
          if (next.length) {
            localStorage.setItem(galleryQueueKey(selected.id), JSON.stringify(next));
          } else {
            localStorage.removeItem(galleryQueueKey(selected.id));
          }
          return next;
        });
        addToast({ type: "success", title: "Gallery image uploaded", message: file.name });
      } else {
        setUploads((prev) => ({ ...prev, [type]: { name: file.name, size: file.size, status: "success", progress: 100 } }));
        addToast({ type: "success", title: "Asset uploaded" });
      }
    } catch (e) {
      if (type !== "GALLERY") {
        setUploads((prev) => ({ ...prev, [type]: { name: file.name, size: file.size, status: "error", progress: 0 } }));
      }
      addToast({ type: "error", title: "Upload failed", message: (e as Error).message });
    }
  };

  const handleAssetDelete = async (assetId: string) => {
    if (!selected) return;
    try {
      const res = await fetch(`/api/admin/projects/${selected.id}/assets?assetId=${assetId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      addToast({ type: "success", title: "Asset removed" });
    } catch (e) {
      addToast({ type: "error", title: "Delete failed", message: (e as Error).message });
    }
  };

  const closeAssetsModal = (open: boolean) => {
    setAssetsOpen(open);
    if (!open && selected) {
      localStorage.removeItem(assetsContextKey(selected.id));
    }
  };

  const maxSizeForType = (type: DocumentType) =>
    type === "WALKTHROUGH"
      ? 100 * 1024 * 1024
      : type === "BROCHURE" || type === "FLOOR_PLAN"
        ? TWENTY_MB
        : 10 * 1024 * 1024;

  const formFields = (
    <div className="space-y-4">
      <FormField label="Project Name" required htmlFor="project-name">
        <Input id="project-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
      </FormField>
      <FormField label="Location" required htmlFor="project-location">
        <Input id="project-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} required />
      </FormField>
      <FormField label="Location Link" htmlFor="project-location-link">
        <Input
          id="project-location-link"
          type="url"
          value={form.locationLink}
          onChange={(e) => setForm({ ...form, locationLink: e.target.value })}
          placeholder="https://maps.google.com/..."
        />
      </FormField>
      <FormField label="Price per sqft (₹)" required htmlFor="project-price">
        <Input id="project-price" type="number" value={form.startingPrice} onChange={(e) => setForm({ ...form, startingPrice: e.target.value })} required />
      </FormField>
      <FormField label="Possession Date" htmlFor="project-possession">
        <Input id="project-possession" type="date" value={form.possessionDate} onChange={(e) => setForm({ ...form, possessionDate: e.target.value })} />
      </FormField>
      <FormField label="EOI Status" htmlFor="project-eoi-status">
        <Select
          id="project-eoi-status"
          value={form.eoiStatus}
          onChange={(e) => setForm({ ...form, eoiStatus: e.target.value })}
          options={[
            { value: "OPEN", label: "EOI Open" },
            { value: "CLOSED", label: "EOI Closed" },
          ]}
        />
      </FormField>
      <FormField
        label="EOI form filled by"
        htmlFor="project-eoi-filler"
        hint="Customer = portal form. Channel Partner = uploads EOI document + cancelled cheque."
      >
        <Select
          id="project-eoi-filler"
          value={form.eoiFormFiller}
          onChange={(e) => setForm({ ...form, eoiFormFiller: e.target.value })}
          options={[
            { value: "CUSTOMER", label: "Customer" },
            { value: "CP", label: "Channel Partner" },
          ]}
        />
      </FormField>
      <FormField label="Project Status" htmlFor="project-status">
        <Select
          id="project-status"
          value={form.status}
          onChange={(e) => setForm({ ...form, status: e.target.value })}
          options={[
            { value: "ACTIVE", label: "Active" },
            { value: "INACTIVE", label: "Inactive" },
            { value: "UPCOMING", label: "Upcoming" },
          ]}
        />
      </FormField>
      <FormField label="Description" htmlFor="project-description">
        <Textarea id="project-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} />
      </FormField>

      <div className="space-y-2">
        <span className="text-sm font-medium text-foreground">Project Tags</span>
        <div className="flex flex-wrap gap-2">
          {PROJECT_TAG_SUGGESTIONS.map((tag) => {
            const selected = form.tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setForm({
                  ...form,
                  tags: selected ? form.tags.filter((x) => x !== tag) : [...form.tags, tag],
                })}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  selected
                    ? "border-navy bg-navy text-white"
                    : "border-border bg-white text-navy hover:bg-blue-50"
                }`}
              >
                {tag}
              </button>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Input
            value={form.tagInput}
            onChange={(e) => setForm({ ...form, tagInput: e.target.value })}
            placeholder="Add custom tag"
            onKeyDown={(e) => {
              if (e.key === "Enter" && form.tagInput.trim()) {
                e.preventDefault();
                const next = form.tagInput.trim();
                if (!form.tags.includes(next)) {
                  setForm({ ...form, tags: [...form.tags, next], tagInput: "" });
                } else {
                  setForm({ ...form, tagInput: "" });
                }
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const next = form.tagInput.trim();
              if (!next) return;
              setForm({
                ...form,
                tags: form.tags.includes(next) ? form.tags : [...form.tags, next],
                tagInput: "",
              });
            }}
          >
            Add
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {form.tags.map((tag) => (
            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-xs">
              {tag}
              <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => setForm({ ...form, tags: form.tags.filter((x) => x !== tag) })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <span className="text-sm font-medium text-foreground">Amenities</span>
        <div className="flex gap-2">
          <Input
            value={form.amenityInput}
            onChange={(e) => setForm({ ...form, amenityInput: e.target.value })}
            placeholder="Add amenity"
            onKeyDown={(e) => {
              if (e.key === "Enter" && form.amenityInput.trim()) {
                e.preventDefault();
                setForm({
                  ...form,
                  amenities: [...form.amenities, form.amenityInput.trim()],
                  amenityInput: "",
                });
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!form.amenityInput.trim()) return;
              setForm({
                ...form,
                amenities: [...form.amenities, form.amenityInput.trim()],
                amenityInput: "",
              });
            }}
          >
            Add
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {form.amenities.map((a) => (
            <span key={a} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-xs">
              {a}
              <button type="button" aria-label={`Remove amenity ${a}`} onClick={() => setForm({ ...form, amenities: form.amenities.filter((x) => x !== a) })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-border p-4 space-y-3">
        <span className="text-sm font-medium text-foreground">Per-Project EOI Rules</span>
        <FormField label="Minimum Budget (₹)" htmlFor="min-budget">
          <Input
            id="min-budget"
            type="number"
            value={form.eoiRule.minBudget}
            onChange={(e) => setForm({ ...form, eoiRule: { ...form.eoiRule, minBudget: e.target.value } })}
          />
        </FormField>
        <div className="flex gap-2">
          <Select
            value={form.eoiRule.docInput}
            onChange={(e) => setForm({ ...form, eoiRule: { ...form.eoiRule, docInput: e.target.value } })}
            options={[
              { value: "", label: "Select required document" },
              ...CUSTOMER_EOI_DOCUMENT_TYPES
                .filter((t) => !form.eoiRule.requiredDocuments.includes(t))
                .map((t) => ({ value: t, label: CUSTOMER_DOCUMENT_LABELS[t] })),
            ]}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!form.eoiRule.docInput.trim()) return;
              setForm({
                ...form,
                eoiRule: {
                  ...form.eoiRule,
                  requiredDocuments: [...form.eoiRule.requiredDocuments, form.eoiRule.docInput.trim()],
                  docInput: "",
                },
              });
            }}
          >
            Add
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {form.eoiRule.requiredDocuments.map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1 text-xs">
              {CUSTOMER_DOCUMENT_LABELS[d as keyof typeof CUSTOMER_DOCUMENT_LABELS] || d}
              <button type="button" aria-label={`Remove required document ${d}`} onClick={() => setForm({
                ...form,
                eoiRule: { ...form.eoiRule, requiredDocuments: form.eoiRule.requiredDocuments.filter((x) => x !== d) },
              })}>
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-foreground">Unit Preferences &amp; Budget Ranges</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setForm({
                ...form,
                unitPreferences: [...form.unitPreferences, { label: "", budgetRanges: [], budgetInput: "" }],
              })
            }
          >
            <Plus className="h-4 w-4" /> Add Unit Type
          </Button>
        </div>
        {form.unitPreferences.map((pref, index) => (
          <div key={index} className="rounded-lg border border-border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Unit {index + 1}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove unit ${index + 1}`}
                onClick={() =>
                  setForm({
                    ...form,
                    unitPreferences: form.unitPreferences.filter((_, i) => i !== index),
                  })
                }
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <FormField label="Unit preference label" htmlFor={`unit-label-${index}`}>
              <Input
                id={`unit-label-${index}`}
                value={pref.label}
                onChange={(e) => {
                  const next = [...form.unitPreferences];
                  next[index] = { ...next[index], label: e.target.value };
                  setForm({ ...form, unitPreferences: next });
                }}
                placeholder="e.g. 2 BHK, 3 BHK Premium"
              />
            </FormField>
            <div className="flex gap-2">
              <Input
                value={pref.budgetInput}
                onChange={(e) => {
                  const next = [...form.unitPreferences];
                  next[index] = { ...next[index], budgetInput: e.target.value };
                  setForm({ ...form, unitPreferences: next });
                }}
                placeholder="Budget range e.g. 75L - 1Cr"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (!pref.budgetInput.trim()) return;
                  const next = [...form.unitPreferences];
                  next[index] = {
                    ...next[index],
                    budgetRanges: [...next[index].budgetRanges, pref.budgetInput.trim()],
                    budgetInput: "",
                  };
                  setForm({ ...form, unitPreferences: next });
                }}
              >
                Add range
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {pref.budgetRanges.map((range) => (
                <span key={range} className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-xs">
                  {range}
                  <button
                    type="button"
                    aria-label={`Remove budget range ${range}`}
                    onClick={() => {
                      const next = [...form.unitPreferences];
                      next[index] = {
                        ...next[index],
                        budgetRanges: next[index].budgetRanges.filter((r) => r !== range),
                      };
                      setForm({ ...form, unitPreferences: next });
                    }}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-foreground">FAQs</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setForm({ ...form, faqs: [...form.faqs, { question: "", answer: "" }] })}
          >
            <Plus className="h-4 w-4" /> Add FAQ
          </Button>
        </div>
        {form.faqs.map((faq, index) => (
          <div key={index} className="rounded-lg border border-border p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">FAQ {index + 1}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove FAQ ${index + 1}`}
                onClick={() => setForm({ ...form, faqs: form.faqs.filter((_, i) => i !== index) })}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <FormField label="Question" htmlFor={`faq-q-${index}`}>
              <Input
                id={`faq-q-${index}`}
                value={faq.question}
                onChange={(e) => {
                  const faqs = [...form.faqs];
                  faqs[index] = { ...faqs[index], question: e.target.value };
                  setForm({ ...form, faqs });
                }}
              />
            </FormField>
            <FormField label="Answer" htmlFor={`faq-a-${index}`}>
              <Textarea
                id={`faq-a-${index}`}
                value={faq.answer}
                onChange={(e) => {
                  const faqs = [...form.faqs];
                  faqs[index] = { ...faqs[index], answer: e.target.value };
                  setForm({ ...form, faqs });
                }}
                rows={2}
              />
            </FormField>
          </div>
        ))}
      </div>
    </div>
  );

  const modalFooter = (isEdit: boolean) => (
    <>
      <Button variant="ghost" onClick={discardDraft}>Discard draft</Button>
      <Button variant="outline" onClick={() => (isEdit ? setEditOpen(false) : setAddOpen(false))}>Cancel</Button>
      <Button loading={saving} onClick={() => handleSave(isEdit)}>
        {isEdit ? "Save Changes" : "Create Project"}
      </Button>
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Manage real estate projects and EOI settings"
        actions={
          <Button onClick={openAdd}>
            <Plus className="h-4 w-4" /> Add Project
          </Button>
        }
      />

      {assetsResumeBanner && (
        <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <span>
            Resume managing assets for <strong>{assetsResumeBanner.projectName}</strong>?
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setAssetsResumeBanner(null)}>Dismiss</Button>
            <Button size="sm" onClick={() => resumeAssets(assetsResumeBanner.projectId)}>Resume</Button>
          </div>
        </div>
      )}

      <DataTable
        columns={[
          { key: "name", header: "Project" },
          { key: "location", header: "Location" },
          {
            key: "tags",
            header: "Tags",
            render: (row) => {
              const tags = ((row as Project).tags || []).slice(0, 3);
              if (!tags.length) return "—";
              return (
                <div className="flex flex-wrap gap-1">
                  {tags.map((tag) => (
                    <span key={tag} className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                      {tag}
                    </span>
                  ))}
                </div>
              );
            },
          },
          { key: "status", header: "Status", render: (row) => <StatusBadge status={row.status as string} /> },
          { key: "eoiStatus", header: "EOI", render: (row) => <StatusBadge status={row.eoiStatus === "OPEN" ? "OPEN" : "CLOSED_PROJECT"} /> },
          {
            key: "eoiFormFiller",
            header: "Form by",
            render: (row) => (row.eoiFormFiller === "CP" ? "Channel Partner" : "Customer"),
          },
          {
            key: "eoiCount",
            header: "EOIs",
            render: (row) => (
              <Link
                href={`/admin/eois?projectId=${encodeURIComponent((row as Project).id)}`}
                className="font-medium text-blue-600 hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                {String(row.eoiCount ?? 0)}
              </Link>
            ),
          },
          { key: "activeCPs", header: "Active CPs" },
          { key: "closures", header: "Approved EOIs" },
        ]}
        data={projects}
        loading={isLoading}
        emptyTitle={projectQuery || eoiStatusFilter ? "No matching projects" : "No projects yet"}
        emptyDescription={projectQuery || eoiStatusFilter ? "Try a different search or EOI status." : "Create your first project to start accepting EOIs."}
        filters={
          <>
            <div className="relative w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={projectSearch}
                onChange={(event) => setProjectSearch(event.target.value)}
                placeholder="Search project, location, tag"
                className="pl-9"
                aria-label="Search projects"
              />
            </div>
            <Select
              label=""
              aria-label="Filter by project EOI status"
              value={eoiStatusFilter}
              onChange={(event) => setEoiStatusFilter(event.target.value)}
              options={[
                { value: "", label: "All EOI statuses" },
                { value: "OPEN", label: "EOI open" },
                { value: "CLOSED", label: "EOI closed" },
              ]}
              className="w-44"
            />
          </>
        }
        actions={(row) => (
          <div className="flex gap-2 justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openAssets(row as Project)}
              title="Manage assets"
              aria-label={`Manage assets for ${(row as Project).name}`}
            >
              <FolderOpen className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openEdit(row as Project)}
              title="Edit project"
              aria-label={`Edit ${(row as Project).name}`}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            {canDelete && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => openDelete(row as Project)}
                title="Delete project"
                aria-label={`Delete ${(row as Project).name}`}
              >
                <Trash2 className="h-4 w-4 text-red-500" />
              </Button>
            )}
          </div>
        )}
      />

      <Modal open={addOpen} onOpenChange={setAddOpen} title="Add Project" size="lg" footer={modalFooter(false)}>
        {formFields}
      </Modal>

      <Modal open={editOpen} onOpenChange={setEditOpen} title="Edit Project" size="lg" footer={modalFooter(true)}>
        {formFields}
      </Modal>

      <Modal open={assetsOpen} onOpenChange={closeAssetsModal} title={`Manage Assets — ${selected?.name}`} size="lg">
        <div className="space-y-6">
          {galleryQueueNames.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              Interrupted gallery upload — re-select: {galleryQueueNames.join(", ")}
            </div>
          )}
          {ASSET_TYPES.map(({ type, label }) => (
            <div key={type}>
              <p className="text-sm font-medium mb-2">{label}</p>
              {type === "BANNER" && (
                <p className="text-xs text-muted-foreground mb-2">
                  Exact dimensions required: {PROJECT_BANNER_WIDTH}×{PROJECT_BANNER_HEIGHT}px (16:5)
                </p>
              )}
              {type === "LOCATION" && (
                <p className="text-xs text-muted-foreground mb-2">
                  Exact dimensions required: {PROJECT_LOCATION_WIDTH}×{PROJECT_LOCATION_HEIGHT}px (16:9).
                  Set Location Link on the project so partners can open maps when they click it.
                </p>
              )}
              <FileUpload
                accept={
                  type === "BANNER" || type === "GALLERY" || type === "LOCATION"
                    ? "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    : type === "CREATIVE"
                      ? "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                      : type === "FLOOR_PLAN"
                        ? "image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
                        : type === "WALKTHROUGH"
                          ? "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                          : "application/pdf,.pdf"
                }
                maxSize={maxSizeForType(type)}
                multiple={type === "GALLERY" || type === "CREATIVE"}
                file={type === "GALLERY" || type === "CREATIVE" ? null : uploads[type] || null}
                onUpload={(file) => handleAssetUpload(type, file)}
                onSizeError={(file, max) =>
                  addToast({
                    type: "error",
                    title: "File too large",
                    message: `${file.name} exceeds ${Math.round(max / (1024 * 1024))}MB limit`,
                  })
                }
              />
            </div>
          ))}
          <div className="space-y-2">
            <p className="text-sm font-medium">Uploaded Assets</p>
            {assets.length === 0 ? (
              <p className="text-sm text-muted-foreground">No assets uploaded yet.</p>
            ) : (
              assets.map((asset) => (
                <div key={asset.id} className="flex items-center justify-between rounded-lg border border-border p-3 text-sm">
                  <div>
                    <p className="font-medium">{asset.fileName}</p>
                    <p className="text-xs text-muted-foreground">{asset.type}</p>
                  </div>
                  {canDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleAssetDelete(asset.id)}
                      title="Delete asset"
                      aria-label={`Delete ${asset.fileName}`}
                    >
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Project"
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" loading={saving} onClick={handleDelete}>Delete</Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Are you sure you want to delete <strong className="text-foreground">{selected?.name}</strong>? This action cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
