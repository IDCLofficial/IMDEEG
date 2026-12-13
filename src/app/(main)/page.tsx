import { Hero } from "@/app/components/Hero";
import Reveal from "@/app/components/Reveal";
import AboutSection from "@/app/components/AboutSection";
import AboutCommisioner from "@/app/components/AboutCommisioner";
import QuickLinks from "@/app/components/QuickLinks";
import FeaturedPartners from "@/app/components/FeaturedPartners";
import Stats from "@/app/components/Stats";
import CTASection from "@/app/components/CTASection";
import Footer from "@/app/components/Footer";
import Advertisement from "@/app/components/Advertisement";
import DataSection from "@/app/components/DataSection";
import { getNewsListByCategoryId } from "./news/newsList";
import { NewsPost } from "../../../lib/types";
import { LatestNews } from "./news/[slug]/LatestNews";
import Chatbot from "../components/Chatbot";
import SkillUpAd from "@/components/SkillUpAd";
import AnnouncementBanner from "../components/AnnouncementBanner";

export const metadata = {
	alternates: { canonical: "/" },
};

export default async function Home() {
  const latestNewsList = await getNewsListByCategoryId("2XfChLa0hKTuDeJOciEZTI", 1);
  return (
    <div className="h-screen w-full">
      <Chatbot />
      <AnnouncementBanner />
      <Hero
        title="Imo State Ministry of Digital Economy and eGovernment" 
        caption="Driving Digital Transformation" 
        subtitle="Positioning Imo as Nigeria’s leading digital economy state by deploying e‑government platforms, building smart city infrastructure, and expanding connectivity across communities. Through SkillUp Imo, we equip youths and entrepreneurs with in‑demand digital skills, creating jobs, powering startups, and delivering faster, more transparent public services for all Imolites." 
      />
      <Reveal variant="fadeUp" delay={0.1}>
        <AboutSection 
          title="About Us"
          subtitle="The Imo State Ministry of Digital Economy and E-Government (IMDEEG) was established in 2022 under the leadership of His Excellency, Senator Hope Uzodinma, the Governor of Imo State. The goal of the Ministry is to transform Imo State into a digitally empowered society and a knowledge-based economy."
          image1="/images/homeImage1.png"
          image2="/images/advert_flier.png"
        />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.2}>
        <AboutCommisioner 
          imgSrc="/images/commissioner.png" 
          title="About The Commissioner" 
        />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.25}>
        <DataSection />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.3}>
        <SkillUpAd />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.25}>
        <section className="w-full flex flex-col gap-8">
          <QuickLinks />
          {latestNewsList.length !== 0 && <div className="relative w-full p-4 md:p-8 bg-[#f3f8fa] md:py-12">
            <h2 className="text-dark-primary text-xl md:text-[3xl] lg:text-[43px] font-medium text-center mb-4 md:mb-8">Latest News</h2>
            <div className="flex items-center justify-center gap-8">
              {latestNewsList.map((item:NewsPost, idx:number) => (
                <LatestNews key={idx} item={item} />
              ))}
            </div>
          </div>}
        </section>
      </Reveal>
      <Reveal variant="fadeUp" delay={0.35}>
        <Stats />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.45}>
        <FeaturedPartners />
      </Reveal>
      <Reveal variant="fadeUp" delay={0.5}>
        <CTASection 
          heading="Ready to Experience the New Imo?"
          subtext="Discover our vision for an inclusive, empowered, and connected state."
          buttonLabel="Contact Us"
          buttonHref="/contact-us"
        />
      </Reveal>
      <Reveal variant="fadeIn" delay={0.55}>
        <Footer/>
      </Reveal>
    </div>
  );
}
