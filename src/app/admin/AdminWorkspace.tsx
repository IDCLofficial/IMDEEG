"use client";

import { useCallback, useEffect, useState } from "react";

type Registration = Record<string, string>;
type ApiResult = {
	ok: boolean;
	message?: string;
	authenticated?: boolean;
	data?: Registration[];
	total?: number;
	source?: string;
	courses?: CourseCount[];
};
type CourseCount = {
	course: string;
	count: number;
	selected_course?: string;
	course_stream?: string;
};

const PAGE_SIZE = 50;

const fieldGroups = [
	{
		title: "Personal information",
		fields: [
			"full_name",
			"phone_number",
			"email",
			"gender",
			"age_bracket",
			"marital_status",
			"state_of_origin",
			"nin",
			"imssbn",
		],
	},
	{
		title: "Address",
		fields: [
			"local_government",
			"town",
			"ward",
			"polling_unit",
			"residential_address",
		],
	},
	{
		title: "Programme",
		fields: [
			"selected_course",
			"course_stream",
			"class_group",
			"selected_center",
			"time_frame",
			"has_disability",
			"disability_type",
		],
	},
	{
		title: "Education and banking",
		fields: [
			"bank_name",
			"account_number",
			"highest_qualification",
			"course_of_study",
			"institution",
			"digital_skills",
		],
	},
	{
		title: "Next of kin",
		fields: ["nok_name", "nok_phone", "nok_nin", "nok_relationship"],
	},
	{
		title: "Registration status",
		fields: [
			"status",
			"is_active",
			"email_confirmed",
			"completed_registration",
			"cohort5_next_steps_email_sent_at",
		],
	},
] as const;

const booleanFields = new Set([
	"has_disability",
	"is_active",
	"email_confirmed",
	"completed_registration",
]);

const selectFields: Record<string, { value: string; label: string }[]> = {
	course_stream: [
		{ value: "", label: "Not set" },
		{ value: "1", label: "Stream 1" },
		{ value: "2", label: "Stream 2" },
	],
	class_group: [
		{ value: "", label: "Not set" },
		{ value: "A", label: "Group A" },
		{ value: "B", label: "Group B" },
		{ value: "C", label: "Group C" },
	],
};

function labelFor(field: string) {
	return field.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function readJson(response: Response) {
	const result = (await response.json()) as ApiResult;
	if (!response.ok || !result.ok) {
		throw new Error(result.message || "The request could not be completed.");
	}
	return result;
}

function emptyForm() {
	return Object.fromEntries(fieldGroups.flatMap((group) => group.fields).map((field) => [field, ""])) as Registration;
}

export default function AdminWorkspace() {
	const [authenticated, setAuthenticated] = useState<boolean | null>(null);
	const [authError, setAuthError] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [records, setRecords] = useState<Registration[]>([]);
	const [courseCounts, setCourseCounts] = useState<CourseCount[]>([]);
	const [activeCourse, setActiveCourse] = useState("");
	const [activeCourseFilter, setActiveCourseFilter] = useState({ course: "", stream: "" });
	const [total, setTotal] = useState(0);
	const [source, setSource] = useState("");
	const [offset, setOffset] = useState(0);
	const [searchInput, setSearchInput] = useState("");
	const [searchTerm, setSearchTerm] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [formOpen, setFormOpen] = useState(false);
	const [editingId, setEditingId] = useState("");
	const [formValues, setFormValues] = useState<Registration>(emptyForm);
	const [saving, setSaving] = useState(false);
	const [csvFile, setCsvFile] = useState<File | null>(null);
	const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
	const [importing, setImporting] = useState(false);

	const loadRecords = useCallback(async (nextOffset: number, query: string, course = "", stream = "") => {
		setLoading(true);
		setError("");
		try {
			const params = new URLSearchParams({
				limit: String(PAGE_SIZE),
				offset: String(nextOffset),
				sort: "-created_at",
			});
			if (query) params.set("q", query);
			if (course === "Course not selected") params.set("course_missing", "1");
			else if (course) {
				params.set("selected_course", course);
				if (stream) params.set("course_stream", stream);
			}
			const result = await readJson(
				await fetch(`/api/registrations/csv?${params.toString()}`, {
					cache: "no-store",
				}),
			);
			setRecords(result.data ?? []);
			setTotal(result.total ?? 0);
			setSource(result.source ?? "");
			setOffset(nextOffset);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to load registrations.");
		} finally {
			setLoading(false);
		}
	}, []);

	const loadCourseCounts = useCallback(async () => {
		try {
			const result = await readJson(
				await fetch("/api/registrations/csv/courses", { cache: "no-store" }),
			);
			setCourseCounts(result.courses ?? []);
			setSource(result.source ?? "");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to load course totals.");
		}
	}, []);

	useEffect(() => {
		let active = true;
		void fetch("/api/auth", { cache: "no-store" })
			.then(readJson)
			.then((result) => {
				if (active) setAuthenticated(Boolean(result.authenticated));
			})
			.catch((err: unknown) => {
				if (active) {
					setAuthError(err instanceof Error ? err.message : "Unable to check admin session.");
					setAuthenticated(false);
				}
			});
		return () => {
			active = false;
		};
	}, []);

	useEffect(() => {
		if (authenticated) {
			void loadRecords(0, "", "", "");
			void loadCourseCounts();
		}
	}, [authenticated, loadCourseCounts, loadRecords]);

	const handleLogin = async (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setAuthError("");
		try {
			await readJson(
				await fetch("/api/auth", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ email, password }),
				}),
			);
			setPassword("");
			setAuthenticated(true);
		} catch (err) {
			setAuthError(err instanceof Error ? err.message : "Unable to sign in.");
		}
	};

	const handleLogout = async () => {
		try {
			await readJson(await fetch("/api/auth", { method: "DELETE" }));
			setAuthenticated(false);
			setRecords([]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to sign out.");
		}
	};

	const handleSearch = (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const query = searchInput.trim();
		setSearchTerm(query);
		void loadRecords(0, query, activeCourseFilter.course, activeCourseFilter.stream);
	};

	const viewCourse = (item: CourseCount) => {
		const course = item.selected_course ?? item.course;
		const stream = item.course_stream ?? "";
		setActiveCourse(item.course);
		setActiveCourseFilter({ course, stream });
		setSearchInput("");
		setSearchTerm("");
		void loadRecords(0, "", course, stream);
	};

	const viewAllCourses = () => {
		setActiveCourse("");
		setActiveCourseFilter({ course: "", stream: "" });
		setSearchInput("");
		setSearchTerm("");
		void loadRecords(0, "", "", "");
	};

	const openCreateForm = () => {
		const initial = emptyForm();
		initial.status = "pending";
		initial.is_active = "true";
		initial.email_confirmed = "false";
		initial.completed_registration = "false";
		initial.has_disability = "false";
		setEditingId("");
		setFormValues(initial);
		setFormOpen(true);
		setError("");
	};

	const openEditForm = (record: Registration) => {
		setEditingId(record.id);
		setFormValues(
			Object.fromEntries(
				fieldGroups.flatMap((group) => group.fields).map((field) => [field, record[field] ?? ""]),
			) as Registration,
		);
		setFormOpen(true);
		setError("");
	};

	const saveRecord = async (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setSaving(true);
		setError("");
		setNotice("");
		const isEditing = Boolean(editingId);
		try {
			const response = await fetch(
				isEditing
					? `/api/registrations/csv/${encodeURIComponent(editingId)}`
					: "/api/registrations/csv",
				{
					method: isEditing ? "PATCH" : "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(formValues),
				},
			);
			await readJson(response);
			setFormOpen(false);
			setNotice(isEditing ? "Registration updated." : "Registration created.");
			await Promise.all([
				loadRecords(offset, searchTerm, activeCourseFilter.course, activeCourseFilter.stream),
				loadCourseCounts(),
			]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to save registration.");
		} finally {
			setSaving(false);
		}
	};

	const deleteRecord = async (record: Registration) => {
		if (!window.confirm(`Delete the registration for ${record.full_name || record.id}? This cannot be undone.`)) {
			return;
		}
		setError("");
		setNotice("");
		try {
			await readJson(
				await fetch(`/api/registrations/csv/${encodeURIComponent(record.id)}`, {
					method: "DELETE",
				}),
			);
			setNotice("Registration deleted.");
			await Promise.all([
				loadRecords(offset, searchTerm, activeCourseFilter.course, activeCourseFilter.stream),
				loadCourseCounts(),
			]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to delete registration.");
		}
	};

	const exportCsv = async () => {
		setError("");
		try {
			const response = await fetch("/api/registrations/csv/download", { cache: "no-store" });
			if (!response.ok) {
				const result = (await response.json()) as ApiResult;
				throw new Error(result.message || "CSV export failed.");
			}
			const blobUrl = URL.createObjectURL(await response.blob());
			const anchor = document.createElement("a");
			anchor.href = blobUrl;
			anchor.download = "registrations.csv";
			anchor.click();
			URL.revokeObjectURL(blobUrl);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to export CSV.");
		}
	};

	const uploadCsv = async (event: React.FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (!csvFile) {
			setError("Choose a CSV file first.");
			return;
		}
		if (
			importMode === "replace" &&
			!window.confirm("Replace mode overwrites the current registrations dataset. Continue?")
		) {
			return;
		}

		setImporting(true);
		setError("");
		setNotice("");
		try {
			const formData = new FormData();
			formData.set("file", csvFile);
			const result = await readJson(
				await fetch(`/api/registrations/csv/import?mode=${importMode}`, {
					method: "POST",
					body: formData,
				}),
			);
			setCsvFile(null);
			setNotice(`CSV ${importMode} completed. ${result.total ?? 0} rows processed.`);
			await Promise.all([
				loadRecords(0, searchTerm, activeCourseFilter.course, activeCourseFilter.stream),
				loadCourseCounts(),
			]);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Unable to import CSV.");
		} finally {
			setImporting(false);
		}
	};

	if (authenticated === null) {
		return <main className="mx-auto max-w-5xl p-8 text-slate-600">Checking admin session…</main>;
	}

	if (!authenticated) {
		return (
			<main className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
				<form onSubmit={handleLogin} className="w-full max-w-md space-y-5 rounded-xl border bg-white p-8 shadow-sm">
					<div>
						<p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">IMDEEG Admin</p>
						<h1 className="mt-2 text-2xl font-bold text-slate-900">Sign in</h1>
						<p className="mt-2 text-sm text-slate-600">Use the administrator credentials configured on the server.</p>
					</div>
					<label className="block text-sm font-medium text-slate-700">
						Email
						<input
							type="email"
							autoComplete="username"
							required
							value={email}
							onChange={(event) => setEmail(event.target.value)}
							className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
						/>
					</label>
					<label className="block text-sm font-medium text-slate-700">
						Password
						<input
							type="password"
							autoComplete="current-password"
							required
							value={password}
							onChange={(event) => setPassword(event.target.value)}
							className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
						/>
					</label>
					{authError && <p role="alert" className="text-sm text-red-700">{authError}</p>}
					<button className="w-full rounded-md bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800">
						Sign in
					</button>
				</form>
			</main>
		);
	}

	return (
		<main className="mx-auto max-w-7xl space-y-6 p-4 text-slate-900 sm:p-8">
			<header className="flex flex-wrap items-center justify-between gap-4">
				<div>
					<p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">IMDEEG Admin</p>
					<h1 className="mt-1 text-2xl font-bold">Registration records</h1>
					<p className="mt-1 text-sm text-slate-600">
						{source === "csv" ? "CSV source" : "PostgreSQL source"} · {total.toLocaleString()} matching records
					</p>
				</div>
				<button onClick={handleLogout} className="rounded-md border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">
					Sign out
				</button>
			</header>

			{error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
			{notice && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

			<section className="overflow-hidden rounded-xl border bg-white">
				<div className="border-b px-4 py-3">
					<h2 className="font-semibold">Registrations by course</h2>
					<p className="mt-1 text-sm text-slate-600">
						Graphic Design and Video & Photo Editing are split by stream. Select a course to see its registrants in the table below.
					</p>
				</div>
				<div className="overflow-x-auto">
					<table className="w-full text-left text-sm">
						<thead className="bg-slate-50 text-xs uppercase text-slate-600">
							<tr>
								<th className="px-4 py-3">Course</th>
								<th className="px-4 py-3">Registrations</th>
								<th className="px-4 py-3">Action</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-slate-100">
							{courseCounts.map((item) => (
								<tr
									key={`${item.course}-${item.course_stream ?? ""}`}
									className={activeCourse === item.course ? "bg-emerald-50" : ""}
								>
									<td className="px-4 py-3 font-medium">{item.course}</td>
									<td className="px-4 py-3">{item.count.toLocaleString()}</td>
									<td className="px-4 py-3">
										<button
											type="button"
											onClick={() => viewCourse(item)}
											aria-pressed={activeCourse === item.course}
											className="rounded border border-emerald-700 px-3 py-1 text-emerald-800 hover:bg-emerald-50"
										>
											{activeCourse === item.course ? "Showing users" : "View users"}
										</button>
									</td>
								</tr>
							))}
							{courseCounts.length === 0 && (
								<tr>
									<td colSpan={3} className="px-4 py-6 text-center text-slate-500">
										No course registrations found.
									</td>
								</tr>
							)}
						</tbody>
					</table>
				</div>
			</section>

			<section className="grid gap-4 rounded-xl border bg-white p-4 md:grid-cols-[1fr_auto]">
				<form onSubmit={handleSearch} className="flex flex-wrap gap-2">
					<input
						aria-label="Search registrations"
						value={searchInput}
						onChange={(event) => setSearchInput(event.target.value)}
						placeholder="Search name, email, phone, NIN, or ID"
						className="min-w-60 flex-1 rounded-md border border-slate-300 px-3 py-2"
					/>
					<button className="rounded-md bg-slate-800 px-4 py-2 font-medium text-white">Search</button>
					<button
						type="button"
						onClick={() => {
							setSearchInput("");
							setSearchTerm("");
							viewAllCourses();
						}}
						className="rounded-md border border-slate-300 px-4 py-2"
					>
						Clear
					</button>
				</form>
				<div className="flex flex-wrap gap-2">
					<button onClick={openCreateForm} className="rounded-md bg-emerald-700 px-4 py-2 font-medium text-white">
						Add registration
					</button>
					<button onClick={exportCsv} className="rounded-md border border-slate-300 px-4 py-2">
						Export CSV
					</button>
				</div>
			</section>

			<section className="rounded-xl border bg-white p-4">
				<form onSubmit={uploadCsv} className="flex flex-wrap items-end gap-3">
					<label className="min-w-56 flex-1 text-sm font-medium text-slate-700">
						Import CSV
						<input
							type="file"
							accept=".csv,text/csv"
							onChange={(event) => setCsvFile(event.target.files?.[0] ?? null)}
							className="mt-1 block w-full text-sm"
						/>
					</label>
					<label className="text-sm font-medium text-slate-700">
						Import mode
						<select
							value={importMode}
							onChange={(event) => setImportMode(event.target.value as "merge" | "replace")}
							className="mt-1 block rounded-md border border-slate-300 px-3 py-2"
						>
							<option value="merge">Merge</option>
							<option value="replace">Replace dataset</option>
						</select>
					</label>
					<button
						disabled={!csvFile || importing}
						className="rounded-md border border-slate-300 px-4 py-2 disabled:opacity-50"
					>
						{importing ? "Importing…" : "Import CSV"}
					</button>
				</form>
				<p className="mt-2 text-xs text-slate-500">
					Merge is the default. Replace overwrites the current dataset and requires confirmation.
				</p>
			</section>

			{formOpen && (
				<section className="rounded-xl border bg-white p-5">
					<div className="mb-4 flex items-center justify-between gap-4">
						<h2 className="text-xl font-semibold">{editingId ? "Edit registration" : "Add registration"}</h2>
						<button type="button" onClick={() => setFormOpen(false)} className="rounded-md border px-3 py-1.5">
							Close
						</button>
					</div>
					<form onSubmit={saveRecord} className="space-y-5">
						{fieldGroups.map((group) => (
							<fieldset key={group.title} className="rounded-lg border border-slate-200 p-4">
								<legend className="px-2 font-semibold">{group.title}</legend>
								<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
									{group.fields.map((field) => (
										<label key={field} className="block text-sm font-medium text-slate-700">
											{labelFor(field)}
											{booleanFields.has(field) ? (
												<select
													value={formValues[field] ?? ""}
													onChange={(event) => setFormValues({ ...formValues, [field]: event.target.value })}
													className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
												>
													<option value="">Not set</option>
													<option value="true">Yes</option>
													<option value="false">No</option>
												</select>
											) : selectFields[field] ? (
												<select
													value={formValues[field] ?? ""}
													onChange={(event) => setFormValues({ ...formValues, [field]: event.target.value })}
													className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
												>
													{selectFields[field].map((option) => (
														<option key={option.value || "none"} value={option.value}>
															{option.label}
														</option>
													))}
												</select>
											) : (
												<input
													type="text"
													value={formValues[field] ?? ""}
													onChange={(event) => setFormValues({ ...formValues, [field]: event.target.value })}
													className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
												/>
											)}
										</label>
									))}
								</div>
							</fieldset>
						))}
						<div className="flex flex-wrap gap-2">
							<button disabled={saving} className="rounded-md bg-emerald-700 px-5 py-2 font-semibold text-white disabled:opacity-50">
								{saving ? "Saving…" : editingId ? "Save changes" : "Create registration"}
							</button>
							<button type="button" onClick={() => setFormOpen(false)} className="rounded-md border px-5 py-2">
								Cancel
							</button>
						</div>
					</form>
				</section>
			)}

			<section className="overflow-hidden rounded-xl border bg-white">
				{activeCourse && (
					<div className="flex flex-wrap items-center justify-between gap-2 border-b bg-emerald-50 px-4 py-3 text-sm">
						<p>Showing registrations for <strong>{activeCourse}</strong></p>
						<button type="button" onClick={viewAllCourses} className="rounded border border-emerald-700 px-3 py-1 text-emerald-800">
							Show all courses
						</button>
					</div>
				)}
				<div className="overflow-x-auto">
					<table className="w-full min-w-[850px] text-left text-sm">
						<thead className="bg-slate-50 text-xs uppercase text-slate-600">
							<tr>
								<th className="px-4 py-3">Name</th>
								<th className="px-4 py-3">Email / phone</th>
								<th className="px-4 py-3">NIN</th>
								<th className="px-4 py-3">Course / centre</th>
								<th className="px-4 py-3">Status</th>
								<th className="px-4 py-3">Actions</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-slate-100">
							{records.map((record) => (
								<tr key={record.id}>
									<td className="px-4 py-3 font-medium">{record.full_name}</td>
									<td className="px-4 py-3">{record.email}<br />{record.phone_number}</td>
									<td className="px-4 py-3">{record.nin}</td>
									<td className="px-4 py-3">
										{record.selected_course}
										{record.course_stream ? ` · Stream ${record.course_stream}` : ""}
										{record.class_group ? ` · Group ${record.class_group}` : ""}
										<br />{record.selected_center}
									</td>
									<td className="px-4 py-3">{record.status}</td>
									<td className="px-4 py-3">
										<div className="flex gap-2">
											<button onClick={() => openEditForm(record)} className="rounded border px-2.5 py-1">Edit</button>
											<button onClick={() => void deleteRecord(record)} className="rounded border border-red-200 px-2.5 py-1 text-red-700">Delete</button>
										</div>
									</td>
								</tr>
							))}
							{!loading && records.length === 0 && (
								<tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No registrations found.</td></tr>
							)}
						</tbody>
					</table>
				</div>
				<div className="flex items-center justify-between border-t px-4 py-3 text-sm text-slate-600">
					<span>{loading ? "Loading…" : `Showing ${records.length ? offset + 1 : 0}–${offset + records.length} of ${total}`}</span>
					<div className="flex gap-2">
						<button
							disabled={loading || offset === 0}
							onClick={() => void loadRecords(Math.max(0, offset - PAGE_SIZE), searchTerm, activeCourseFilter.course, activeCourseFilter.stream)}
							className="rounded border px-3 py-1.5 disabled:opacity-50"
						>
							Previous
						</button>
						<button
							disabled={loading || offset + PAGE_SIZE >= total}
							onClick={() => void loadRecords(offset + PAGE_SIZE, searchTerm, activeCourseFilter.course, activeCourseFilter.stream)}
							className="rounded border px-3 py-1.5 disabled:opacity-50"
						>
							Next
						</button>
					</div>
				</div>
			</section>
		</main>
	);
}
