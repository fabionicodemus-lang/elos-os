update storage.buckets as bucket
set allowed_mime_types = bucket.allowed_mime_types || array(
  select mime_type
  from unnest(array['application/xml', 'text/xml']) as types(mime_type)
  where not (mime_type = any(bucket.allowed_mime_types))
)
where bucket.id = 'manual-invoice-documents'
  and not (bucket.allowed_mime_types @> array['application/xml', 'text/xml']);
