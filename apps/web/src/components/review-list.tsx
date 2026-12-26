import type { Review } from '@dh/api/client';
import { Badge } from '@dh/ui';
import { formatDate, partyNames } from '@/lib/text';
import { ReportButton } from './report-button';
import { ReviewActions } from './review-actions';

export function ReviewList({ reviews }: { reviews: Review[] }) {
  return (
    <ul className="px-5 sm:px-8">
      {reviews.map((review) => (
        <li key={review.id} className="border-line border-t py-5 first:border-0">
          <p className="font-medium text-lg">
            {review.stars} of 5 stars
            {review.appeal ? (
              <Badge tone={review.appeal === 'open' ? 'warn' : 'neutral'} className="ml-3">
                {review.appeal === 'open' ? 'Appeal in examination' : 'Appeal decided'}
              </Badge>
            ) : null}
          </p>
          <p className="text-muted">
            {partyNames[review.writtenBy]}, {formatDate(review.createdAt)}
          </p>
          <p className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{review.body}</p>
          {review.reply ? (
            <div className="mt-3 border-line border-l-2 pl-4">
              <p className="text-muted">Reply</p>
              <p className="whitespace-pre-line [overflow-wrap:anywhere]">{review.reply}</p>
            </div>
          ) : null}
          <ReviewActions id={review.id} permissions={review.permissions} />
          <div className="mt-2">
            <ReportButton type="review" id={review.id} name="this review" />
          </div>
        </li>
      ))}
    </ul>
  );
}
