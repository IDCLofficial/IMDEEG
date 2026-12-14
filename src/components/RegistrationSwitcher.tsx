"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { RegistrationForm } from "@/components/RegistrationForm";
import { LookupForm } from "@/components/LookupForm";
import { EditRegistration } from "@/components/EditRegistration";

export function RegistrationSwitcher({ registrationOpen = true }: { registrationOpen?: boolean }) {
	const searchParams = useSearchParams();
	const router = useRouter();

	const editId = searchParams.get("id");
	const isFinding = searchParams.has("find");
	const allowRegistration = searchParams.has("allow");
	const canRegister = registrationOpen || allowRegistration;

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
					canRegister ? (
						<button type='button' onClick={switchMode}>
							New applicant? Register here
						</button>
					) : null
				) : (
					<button type='button' onClick={switchMode}>
						Already registered? Find your registration
					</button>
				)}
			</div>

			{isFinding ? (
				<LookupForm />
			) : canRegister ? (
				<RegistrationForm />
			) : (
				<div className='skillup-notice' role='status'>
					<strong>Registration is currently closed.</strong>
					<p>If you have already registered, use “Find your registration” to review your details.</p>
				</div>
			)}
		</>
	);
}
