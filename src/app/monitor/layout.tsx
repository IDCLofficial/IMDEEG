import "../globals.css";

export const metadata = {
	title: "Gate Monitor",
};

export default function MonitorLayout({ children }: { children: React.ReactNode }) {
	return (
		<html lang="en">
			<body>{children}</body>
		</html>
	);
}
