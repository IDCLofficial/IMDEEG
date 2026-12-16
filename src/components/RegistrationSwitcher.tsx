"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { LookupForm } from "@/components/LookupForm";
import { EditRegistration } from "@/components/EditRegistration";

export function RegistrationSwitcher() {
	const searchParams = useSearchParams();
	const router = useRouter();

	const editId = searchParams.get("id");
	const isFinding = searchParams.has("find");
	const allowRegistration = searchParams.has("allow");
	const canRegister = allowRegistration;

	const switchMode = () => {
		const suffix = allowRegistration ? (isFinding ? "?allow" : "?find&allow") : isFinding ? "" : "?find";
		router.push(`/skill-up${suffix}`);
	};

	if (editId) {
		return <EditRegistration registrationId={editId} />;
	}

	return (
		<>
			<div className='skillup-mode-switch'>
				{isFinding ? (
					<button type='button' onClick={() => router.push("/skill-up")}>
						Back
					</button>
				) : (
					<button type='button' onClick={() => router.push("/skill-up?find")}>
						Already registered? Find your registration
					</button>
				)}
			</div>

			{isFinding ? (
				<LookupForm />
			) : (
				<div className='skillup-notice' role='status'>
					<strong>Registration is currently closed.</strong>
					<p>If you have already registered, use “Find your registration” to review your details.</p>
				</div>
			)}
		</>
	);
}
