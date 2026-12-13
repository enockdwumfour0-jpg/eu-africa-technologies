-- Land listings: per-listing plot size (so new locations are not forced to show 90 x 80), plus two new Eastern Region listings.
alter table public.land_listings
  add column if not exists plot_size text check (plot_size is null or char_length(plot_size) <= 40);

-- Every existing listing with plots keeps the standard size it has always shown.
update public.land_listings set plot_size = '90 x 80' where plot_size is null and plots is not null;

-- Asenema, Okere District (66 plots at GHS 95,000 per plot). Map pin is the Asenema waterfall (6.0483, -0.1078).
insert into public.land_listings (name, region, plots, price_ghs, map_coords, note, status, featured, published, sort_order, plot_size)
select 'Asenema (Okere District)', 'Eastern', 66, 95000, '6.0483,-0.1078',
  'About 1.8 hours from Accra International Airport. 10 minutes from Safari Valley Resort, walking distance from Asenema waterfalls and a 5-minute walk from the main road. Map pin shows the waterfall.',
  'available', true, true, 5, '70 x 100'
where not exists (select 1 from public.land_listings where name = 'Asenema (Okere District)');

-- Adukrom, Aburi area (11 acres, price on request).
insert into public.land_listings (name, region, plots, price_ghs, map_coords, note, status, featured, published, sort_order, plot_size)
select 'Adukrom (Aburi area)', 'Eastern', null, null, null,
  '11 acres of land in Adukrom town, in the Aburi area. Price on request.',
  'available', false, true, 6, null
where not exists (select 1 from public.land_listings where name = 'Adukrom (Aburi area)');
